# WEB=build builds the dashboard bundle in the image; WEB=prebuilt takes it from web-dist/ of the
# build context (for a host whose link to the npm registry is too slow to install esbuild).
ARG WEB=build

# Stage 1: runtime dependencies, installed once and used by the later stages
FROM node:24-alpine AS deps
WORKDIR /app
COPY package.json package-lock.json ./
RUN npm ci --omit=dev && npm cache clean --force

# Stage 2: the production bundle of the dashboard. Of the development dependencies the build
# needs only esbuild, in the version of package.json; the linter and the PDF tools stay out.
FROM deps AS web-build
RUN npm install --no-save --no-audit --no-fund "esbuild@$(node -p "require('./package.json').devDependencies.esbuild")"
COPY src/web/static ./src/web/static
COPY scripts/build-web.mjs ./scripts/build-web.mjs
RUN node scripts/build-web.mjs

# Stage 2, the other way: a bundle built before the image (npm run build:web, copied to web-dist/)
FROM scratch AS web-prebuilt
COPY web-dist /app/src/web/static/dist

FROM web-${WEB} AS bundle

# The sources of the services. Two parts of src/ never run in a container and stay out: the
# replay tool of the evaluation with its data, and the source modules of the dashboard, which
# the bundle replaces (prefs.js is the one file that the page of the bundle loads as it is).
FROM deps AS sources
COPY src ./src
RUN rm -rf src/replay \
 && find src/web/static -mindepth 1 -maxdepth 1 ! -name prefs.js -exec rm -rf {} +

# Stage 3: the runtime that every service uses; only runtime dependencies
FROM node:24-alpine AS runtime

WORKDIR /app
ENV NODE_ENV=production

# The base image is rebuilt less often than its packages get fixes: take the fixed system
# packages now. The services run `node` only, so npm, npx, corepack and yarn of the base image
# are removed; their own dependencies are the largest source of known vulnerabilities in it.
RUN apk upgrade --no-cache \
 && rm -rf /usr/local/lib/node_modules /usr/local/bin/npm /usr/local/bin/npx /usr/local/bin/corepack \
           /usr/local/bin/yarn /usr/local/bin/yarnpkg /opt/yarn-* /root/.npm /tmp/*

COPY package.json package-lock.json ./
COPY --from=deps /app/node_modules ./node_modules

COPY migrations ./migrations
COPY --from=sources /app/src ./src
COPY --from=bundle /app/src/web/static/dist ./src/web/static/dist

USER node

# One target for each service. The targets share every layer of `runtime`; a target adds only
# the command of its service, so the seven images use the disk space and the build time of one.
#   docker build --target collector -t npm-monitor-collector .
FROM runtime AS migrate
CMD ["node", "src/migrate.ts"]

FROM runtime AS collector
CMD ["node", "src/collector/main.ts"]

FROM runtime AS stage1
CMD ["node", "src/stage1/main.ts"]

FROM runtime AS stage2
CMD ["node", "src/stage2/main.ts"]

FROM runtime AS popular
CMD ["node", "src/popular/main.ts"]

FROM runtime AS maintenance
CMD ["node", "src/maintenance/main.ts"]

# the only service that opens a port
FROM runtime AS web
EXPOSE 8090
CMD ["node", "src/web/main.ts"]

# The default target: the same runtime with no service chosen. The production Compose file
# builds it once and gives each service its command (one build, one tag to roll back).
FROM runtime
EXPOSE 8090
CMD ["node", "src/collector/main.ts"]
