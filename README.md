# npm Publication Monitor — containerization

This branch holds the application with its API and database documents and, of the criterion
documents, the one of containerization (this page). The whole project is on the branch [main](https://github.com/Krivetka/npm-publication-monitor/tree/main).

How the npm Publication Monitor is packaged, started and operated. The system runs in Docker
containers on one private server since 14 October 2026, with a public read-only copy of the
dashboard.

| | |
|---|---|
| Image | `Dockerfile` (one image for every service) |
| Whole system on one machine | `compose.full.yml` — database and seven services, nothing else to install |
| Production | `docker-compose.yml` — the services; the database is the PostgreSQL of the host |
| Development | `compose.dev.yml` — the database only; the processes run on the host |
| Optional log shipping | `deploy/compose.logs.yml` |
| Settings | `.env.example` — the main variables with their meaning; the full list is below |
| Deployment | `scripts/deploy.sh` |
| Checks before a deployment and in CI | `npm run check`, `.github/workflows/checks.yml` |

## Run the whole system

Docker with Compose v2 is enough:

```sh
git clone -b containerization https://github.com/Krivetka/npm-publication-monitor.git && cd npm-publication-monitor
docker compose -f compose.full.yml up -d --build
# http://127.0.0.1:8090/npm/        the dashboard
# http://127.0.0.1:8090/npm/api/docs  the API reference
docker compose -f compose.full.yml ps        # "healthy"; the two daily services after 2 min
docker compose -f compose.full.yml down      # add -v to remove the data too
```

The collector starts at the current head of the registry feed, so live publications appear
within a minute. No file has to be edited; a `.env` is optional (`GITHUB_TOKEN` raises the
GitHub budget, `ANALYST_TOKEN` switches the verdicts on).

## Containers

```mermaid
flowchart LR
  subgraph egress [network: egress]
    collector
    stage2
    popular
  end
  subgraph data [network: data — internal, no route out]
    db[(db<br/>postgres:18-alpine<br/>volume pgdata)]
    migrate
    stage1
    maintenance
  end
  subgraph edge [network: edge]
    web
  end
  collector --- db
  stage2 --- db
  popular --- db
  web --- db
  feed[(npm registry feed)] --> collector
  stage2 --> ext[(registry, ecosyste.ms,<br/>deps.dev, GitHub, RDAP)]
  popular --> eco[(ecosyste.ms)]
  user([browser]) -->|127.0.0.1:8090| web
```

Every service is on the network `data`. The diagram shows the second network of a service.

| Container | Role | Command | Networks | Port | Health check | Limit |
|---|---|---|---|---|---|---|
| `db` | PostgreSQL 18; the only state of the system | image default | data | none published | `pg_isready` | 1 GB |
| `migrate` | builds the image, brings the database to the current structure, exits | `node src/migrate.ts` | data | — | exit code 0 | — |
| `collector` | reads the change feed into the journal | `node src/collector/main.ts` | data, egress | — | the feed was polled in the last 5 min | 256 MB, 0.5 CPU |
| `stage1` | scores every event without the network | `node src/stage1/main.ts` | data | — | under 5 000 events behind the journal | 512 MB, 1 CPU |
| `stage2` | enriches candidates from external sources | `node src/stage2/main.ts` | data, egress | — | fewer than 500 candidates wait | 512 MB, 0.5 CPU |
| `popular` | daily list of the 10 000 most popular names | `node src/popular/main.ts` | data, egress | — | the database answers | 256 MB, 0.25 CPU |
| `maintenance` | daily partitions and retention | `node src/maintenance/main.ts` | data | — | the database answers | 128 MB, 0.25 CPU |
| `web` | REST API, WebSocket, dashboard | `node src/web/main.ts` | data, edge | 8090, bound to 127.0.0.1 | the HTTP server answers | 256 MB, 0.5 CPU |

- **Dependencies.** `migrate` waits for a healthy `db`; every service waits for `migrate` to
  end with success (`depends_on` with conditions).
- **Isolation.** The network `data` is internal: the database has no route to the internet
  and no published port. Stage 1 works without the network by design, and in this stack it
  cannot reach it: a request from its container to the registry fails, the name does not resolve (tested).
- **Volume.** `pgdata` holds the database. The services keep no file: every position of the
  pipeline is a row in the database, so a container can be removed and made again at any
  moment.
- **A health check tests the work, not the process.** `src/healthcheck.ts` asks what
  `GET /api/v1/health` asks: a collector that is alive but has not polled for five minutes is
  unhealthy.
- **Stop.** Every process handles SIGTERM: it ends its transaction and closes its
  connections. The whole stack stops in under four seconds, every container with exit code 0
  (measured).
  `init: true` gives each container a proper process 1.
- **Restart.** `restart: unless-stopped`; the stack came back by itself after a reboot of the
  server.
- **Logs.** One JSON object per line on standard output, kept by Docker with rotation
  (10 MB × 5 files per container).

## The image

One `Dockerfile` builds one image, and each service starts it with its own command. The
seven services are one codebase with shared modules (configuration, logging, database
access, the feature catalogue); seven Dockerfiles would build seven copies of the same layers.

| | |
|---|---|
| Base image | `node:24-alpine`: Node 24 runs TypeScript itself, so the image needs no compiler; Alpine keeps it small |
| Stage 1, `deps` | `npm ci --omit=dev`, then the npm cache is removed |
| Stage 2, `web-build` | installs esbuild only and builds the dashboard bundle; this stage is not in the final image |
| Final stage | takes the fixed system packages (`apk upgrade`), removes npm, npx, corepack and yarn of the base image, copies `node_modules` (runtime only), `migrations/`, `src/`, the bundle |
| Known vulnerabilities | Grype in CI on every push. On 3 December 2026 an image built from a base image six weeks old had 1 critical and 53 high findings with a fix, all in the base image (system packages, the Node binary, the dependencies of npm) and none in the packages of the application; after the two steps of the final stage: none |
| User | `node`, not root |
| Port | `EXPOSE 8090` (the web service; the others open none) |
| Settings | environment variables only; no value is written into the image |
| Layer order | dependencies before the source: a change of the code reuses the layer of `node_modules` |
| `.dockerignore` | `node_modules`, `.git`, `.env`, tests, documentation, notes, the local bundle |
| Tag | the commit the image is built from (`IMAGE_TAG`); `latest` is not used |

Measured on 3 December 2026 on the developer machine (the base images were already there):

| | |
|---|---|
| Image size on disk | 297 MB, of which the base image is the largest part |
| Layers of the application | runtime dependencies 32.7 MB, source 2.3 MB, bundle 0.6 MB, migrations 0.1 MB |
| The same application without the optimisations: one stage, the full `node:24` base, all dependencies, `COPY . .` | 2.16 GB (measured once, 3 December) |
| Dependencies with the development tools (not in the image) | 288 MB on the developer machine |
| Build without a cache (`build --no-cache`) | 29 s |
| Build again with nothing changed | 2 s; after a change of the code only the layers of the source and of the bundle are made again |
| Cold start of the stack with an empty volume (the database is made, the migrations run), to the first answer of the API | 19 s |
| `docker compose stop` of the whole stack | 3.5 s, every container with exit code 0 |

### Images

| Image | Purpose | Base and why | Size | Optimisation |
|---|---|---|---|---|
| `npm-monitor:<commit>` | every service of the pipeline and the web process; the command of the container selects the process | `node:24-alpine`: Node 24 runs TypeScript itself, Alpine is the smallest official variant | 297 MB | three stages; runtime dependencies only; npm cache removed; the build tool of the bundle stays in its stage |
| `postgres:18-alpine` | the database of `compose.full.yml` and `compose.dev.yml` | the official image, not changed | 433 MB | — |

## Environment variables

The settings are read in `src/config.ts`; only the log level is read by `src/log.ts`. `.env.example` holds the main variables with
sample values. No variable is required in `compose.full.yml`: its services read `.env` when the file
exists, and the values written in the Compose file win (the address of the database, the
address and port of the web process). In production a service gets only the variables it uses
(`docker-compose.yml`), so the public copy of the dashboard holds no token and no password of
another role.

| Variable | Service | Default | Meaning |
|---|---|---|---|
| `DATABASE_URL` | all | set by `compose.full.yml` | connection of the pipeline |
| `DATABASE_URL_ADMIN`, `DATABASE_URL_WEB` | migrate; web | `DATABASE_URL` | separate database roles for migrations and for the web process (production) |
| `POSTGRES_PASSWORD` | db | `dev` | password of the database of `compose.full.yml`; the database has no published port |
| `FEED_URL` | collector | the public replica of the registry | address of the change feed |
| `FEED_START_SEQ` | collector | empty: the current head | position of the first start |
| `FEED_BATCH_LIMIT`, `FEED_POLL_INTERVAL_MS`, `FEED_REQUEST_TIMEOUT_MS` | collector | 1000, 5000, 30000 | size of a page, pause between polls, timeout |
| `GITHUB_TOKEN` | stage2 | empty: 50 requests an hour | token for the GitHub API (public data only) |
| `RETENTION_EVIDENCE_DAYS`, `RETENTION_DELETE_ALL_AFTER` | maintenance | 30, empty | retention of stored evidence |
| `WEB_HOST`, `WEB_PORT`, `WEB_BASE_PATH` | web | 127.0.0.1, 8090, `/npm` | listening address and path prefix |
| `WEB_PUBLISH_PORT` | web | 8090 | port of the host in `compose.full.yml` |
| `ANALYST_TOKEN` | web | empty: writing is refused | bearer token for verdicts |
| `PUBLIC_DEMO` | web | empty | `1`: account names as pseudonyms, writing answers 403 |
| `LOG_LEVEL` | all | `info` | level of the JSON log |
| `IMAGE_TAG` | Compose | `local` | tag of the image; the deployment sets the commit |
| `STAGE2_REGISTRY_URL`, `STAGE2_ECOSYSTEMS_URL`, `STAGE2_DEPSDEV_URL`, `STAGE2_GITHUB_URL`, `STAGE2_RDAP_URL`, `POPULAR_URL` | stage2; popular | the public addresses | base addresses of the external sources |
| `STAGE2_*_PER_HOUR` (five sources) | stage2 | 3000, 2000, 1000, 50 or 4000 with a token, 200 | request budget of a source for an hour |
| `STAGE2_RDAP_CACHE_DAYS`, `STAGE2_MAX_ATTEMPTS` | stage2 | 30, 5 | cache of domain answers; attempts before a candidate is stored as an error |
| `POPULAR_SIZE`, `POPULAR_KEEP_SNAPSHOTS` | popular | 10000, 7 | size of the list of popular names; daily lists kept |
| `WEB_MAX_STREAM_CLIENTS` | web | 50 | most clients of the WebSocket stream |
| poll intervals and timeouts (`*_INTERVAL_MS`, `*_TIMEOUT_MS`, `*_BATCH_LIMIT`, `STAGE1_POPULAR_RELOAD_MS`) | each worker | in `src/config.ts` | pace of each loop |
| `WEB_BUNDLE` | build | `build` | `prebuilt`: the image takes a dashboard bundle built before (`scripts/deploy.sh`) |
| `GRAFANA_LOKI_URL`, `GRAFANA_LOKI_USER`, `GRAFANA_LOKI_TOKEN` | logs overlay | none | target of the optional log shipping |
| `DEPLOY_REMOTE`, `DEPLOY_HOST`, `DEPLOY_DIR`, `DEPLOY_SKIP_CHECK`, `DEPLOY_PREBUILT` | `scripts/deploy.sh`, on the developer machine | — | where and how to deploy; not read by a container |

## Resource use

The production containers after seven weeks of operation, about 100 000 events a day:

| Container | Memory | CPU |
|---|---|---|
| stage 2 | 223 MB | under 0.1 % |
| stage 1 (holds the sliding windows of 24 hours) | 87 MB | under 0.1 % |
| collector | 37 MB | about 1 % |
| web, and the public copy | 38 MB and 41 MB | under 0.1 % |
| popular, maintenance | 26 MB each | 0 |

Minimum for the whole system with the database: 2 CPU cores, 2 GB of memory, and about
1.2 GB of disk for every month of the journal.

## Build and deployment

```mermaid
flowchart LR
  src[repository] --> deps[stage deps<br/>npm ci --omit=dev]
  deps --> wb[stage web-build<br/>esbuild, bundle]
  deps -->|node_modules| final[final stage<br/>node:24-alpine, USER node]
  wb -->|bundle only| final
  src -->|migrations, src| final
  final --> img[image npm-monitor:commit]
  img --> migrate[migrate<br/>runs once]
  migrate --> svc[seven services<br/>one command each]
  ci[GitHub Actions<br/>checks + image build] -.-> src
  deploy[scripts/deploy.sh<br/>checks, push, build on the server] --> img
```

The build tool of the bundle and the development dependencies stay in their stages. The
deployment script builds the image on the server with the commit as its tag, starts the stack
and removes the images older than the previous one.

## Environments

| File | For | Database | Network |
|---|---|---|---|
| `compose.dev.yml` | development: the processes run on the host with `npm run …` | a container, port 55432 on localhost | — |
| `compose.full.yml` | a reviewer, a demonstration, a new deployment | a container with a volume | three networks, one published port |
| `docker-compose.yml` | the production server | the PostgreSQL of the host, with its nightly backup | host network, services listen on localhost |
| `deploy/compose.logs.yml` | overlay: ships the logs to Grafana Loki | — | — |

Production uses the database of the host for two reasons: the server already has a backup of
its PostgreSQL every night, and the database then outlives every change of the stack.

## Production

- **Server.** One private always-on machine (Ubuntu 26.04, Docker Engine 29, Compose 2.40).
- **Services.** The seven of the table and `web-demo`: the same dashboard with
  `PUBLIC_DEMO=1`, where account names are pseudonyms and writing answers 403.
- **Access.** The full dashboard is reachable in the private network only (nginx, snippet
  `deploy/nginx-npm-monitor.conf`). The public address serves `web-demo` through Tailscale
  Funnel, with TLS.
- **Database roles.** Three roles with different rights: the owner for migrations, one for
  the pipeline, one for the web process (`deploy/db-roles.sql`).
- **Secrets.** Only in the `.env` of the server (mode 600): database passwords, the GitHub
  token, the analyst token. None is in the repository or in the image; a scan for secrets
  runs before every publication of the repository.
- **Deployment.** `sh scripts/deploy.sh` on the developer machine: it runs every check
  (`npm run check`), pushes the commit to the server, builds the image with the commit as its
  tag and restarts the stack. The image of the previous deployment stays for a rollback:
  `IMAGE_TAG=<previous commit> docker compose up -d`.
- **Continuous integration.** GitHub Actions runs the same checks on every push, and a second job parses every Compose file, builds the image and scans it for known vulnerabilities (Grype; a critical finding with a fix fails the run): types, lint,
  tests with a real PostgreSQL and coverage minimums, the bundle, browser tests.
- **Health.** `GET /api/v1/health` answers 503 when the collector has not polled for five
  minutes or stage 1 is far behind.
- **Backups.** A compressed dump of the database every night, the last 15 kept.
- **Operation.** Since 14 October 2026. One outage of ten hours on 5 November (an unattended
  reboot of an encrypted disk); no event was lost, the collector continued from its cursor.

## Requirements: what is claimed, where it is, how to check

The commands assume that the stack of *Run the whole system* is up. `C` stands for
`docker compose -f compose.full.yml`.

Minimum:

| Requirement | Where | How to check |
|---|---|---|
| A Dockerfile for each service | **deviation**: one `Dockerfile`, one image for the seven services of one codebase (section *The image*); the database uses the official image | `C images` |
| Correct layer order | `Dockerfile`: lock file and dependencies, then migrations, source, bundle | change a file in `src/`, run `C build`: the layer of `node_modules` is `CACHED` |
| `.dockerignore` | `.dockerignore` | `C exec web ls -a /app`: no tests, no documents, no `.git`, no `.env` (in Git Bash on Windows write `//app`) |
| Environment variables for all settings | `src/config.ts`, `.env.example`, section *Environment variables* | `grep -rn "process.env" src --include=*.ts`: `config.ts`, and one line in `log.ts` (the level) |
| Volumes for persistent data | `compose.full.yml`: `pgdata` | `C down && C up -d`: the journal is still there; `docker volume ls` |
| Ports with EXPOSE | `Dockerfile`: `EXPOSE 8090` | `docker ps`: only `web` has a published port, bound to 127.0.0.1 |
| Image under 1 GB | — | `docker images npm-monitor`: 297 MB |
| Caches and temporary files removed | `Dockerfile`, stage `deps` | `docker history npm-monitor:local`: dependencies 32.7 MB |
| No unnecessary tools | `Dockerfile`, final stage | `C exec web sh -c "which gcc make git python3 npm npx yarn"` prints nothing |
| Multi-stage build | `Dockerfile`: `deps`, `web-build`, final | `C build` lists the stages |
| No secrets in the image | `.dockerignore` has `.env`; no `ARG` or `ENV` with a secret | `docker inspect npm-monitor:local --format "{{.Config.Env}}"` |
| Non-root user | `Dockerfile`: `USER node` | `C exec web id`: uid 1000 |
| Versioned images, no `latest` in production | `docker-compose.yml`: `IMAGE_TAG`; `scripts/deploy.sh` sets the commit | `grep -rn latest Dockerfile *.yml deploy/` finds nothing |
| A Compose file for local deployment; one command starts all | `compose.full.yml` (the name `docker-compose.yml` is the production file) | `C up -d --build`, then `C ps` |
| Dependencies between services | `compose.full.yml`: `depends_on` with conditions | `C up` starts `db`, then `migrate`, then the services |
| Isolated networks | `compose.full.yml`: `data` (internal), `egress`, `edge` | `C exec stage1 node -e "fetch('https://registry.npmjs.org').then(()=>console.log('open'),()=>console.log('closed'))"` prints `closed` |
| Volume for the database and uploaded files | `pgdata`; the system takes no uploaded file | as above |
| Settings through `.env`, with `.env.example` | `.env.example`; the services of `compose.full.yml` read `.env` when it exists | `cp .env.example .env`, set `LOG_LEVEL=debug`, start: `C logs web` shows a line for every request |
| README: start, images, variables, diagram, resources | this page | — |

Maximum:

| Requirement | Status | Where | How to check |
|---|---|---|---|
| Health check for each container | done | `src/healthcheck.ts`, `healthcheck` of each service in both Compose files; `migrate` by its exit code | `C ps` |
| Resource limits | done in `compose.full.yml`; production has none (7 GB for 0.5 GB of use) | `mem_limit`, `cpus` | `docker stats --no-stream` shows the limits |
| Graceful shutdown | done | SIGTERM handlers of each process; `init: true` | `C stop && C ps -a`: every container `Exited (0)` |
| Automatic restart | done | `restart: unless-stopped` | `C exec collector pkill -9 node` ends the process as a crash does; `docker inspect --format "{{.RestartCount}}" npm-monitor-full-collector-1` then prints 1. (`docker kill` is a stop by the operator, and Docker does not restart after it) |
| Structured logs | done | `src/log.ts`, standard output | `C logs collector`: one JSON object per line |
| Separate Compose files per environment | done | `compose.dev.yml`, `compose.full.yml`, `docker-compose.yml`, overlay `deploy/compose.logs.yml` | section *Environments* |
| Alpine base image | done | `Dockerfile` | |
| Layer caching strategy documented | done | section *The image* | `C build` twice: the second takes 2 s |
| Clean-up of old images | done | `scripts/deploy.sh` keeps the current and the previous image; the build and the known vulnerabilities of the image are checked in CI (`.github/workflows/checks.yml`, job `containers`) | the log of the job |
| Network policies | in part | an internal network; stage 1 and the database have no route out | the network check above |
| Custom base image | not done | the official Node image is enough | |
| Secrets management (Docker secrets, vault) | not done | `.env` with mode 600 on the server; each service gets only its own variables | `docker compose -f docker-compose.yml config` |
| Prometheus metrics | not done | the health endpoint and counters in the database instead | |
| Centralised logging | prepared, not switched on | `deploy/compose.logs.yml` | |
| Debug mode | not done | | |

## Known limits

- One Dockerfile for the seven services, not one for each.
- `docker-compose.yml` is the production file and needs the database of the host; a reviewer
  starts `compose.full.yml`.
- The database of `compose.full.yml` and of `compose.dev.yml` has the password `dev` when
  `POSTGRES_PASSWORD` is not set. It has no published port in the first and is bound to
  localhost in the second; production uses the roles and passwords of the server.
- The deployment is not on a cloud platform: the project has no hosting budget, and the
  database grows by about 1.2 GB a month. `compose.full.yml` needs only Docker and would run
  on a cloud virtual machine unchanged.
- One server is one point of failure, and nothing outside it reports a failure.
- The deployment is started by a person; a push does not deploy.
- No image registry: the image is built on the server from the pushed commit.
- The public address works only while the private server is on.
