# Deployment and containers

How the npm Publication Monitor is packaged, started and operated. The system runs in Docker
containers on one private server since 14 October 2026, with a public read-only copy of the
dashboard. It does not run on a cloud platform; this page says what follows from that.

| | |
|---|---|
| Image | `Dockerfile` (one image for every service) |
| Whole system on one machine | `compose.full.yml` — database and seven services, nothing else to install |
| Production | `docker-compose.yml` — the services; the database is the PostgreSQL of the host |
| Development | `compose.dev.yml` — the database only; the processes run on the host |
| Optional log shipping | `deploy/compose.logs.yml` |
| Settings | `.env.example` — every variable with its meaning |
| Deployment | `scripts/deploy.sh` |
| Checks before a deployment and in CI | `npm run check`, `.github/workflows/checks.yml` |

## Run the whole system

Docker with Compose v2 is enough:

```sh
git clone https://github.com/Krivetka/npm-publication-monitor.git && cd npm-publication-monitor
docker compose -f compose.full.yml up -d --build
# http://127.0.0.1:8090/npm/        the dashboard
# http://127.0.0.1:8090/npm/api/docs  the API reference
docker compose -f compose.full.yml ps        # every service reports "healthy"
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
| `stage2` | enriches candidates from external sources | `node src/stage2/main.ts` | data, egress | — | the queue is read | 512 MB, 0.5 CPU |
| `popular` | daily list of the 10 000 most popular names | `node src/popular/main.ts` | data, egress | — | the database answers | 256 MB |
| `maintenance` | daily partitions and retention | `node src/maintenance/main.ts` | data | — | the database answers | 128 MB |
| `web` | REST API, WebSocket, dashboard | `node src/web/main.ts` | data, edge | 8090, bound to 127.0.0.1 | the HTTP server answers | 256 MB, 0.5 CPU |

- **Dependencies.** `migrate` waits for a healthy `db`; every service waits for `migrate` to
  end with success (`depends_on` with conditions).
- **Isolation.** The network `data` is internal: the database has no route to the internet
  and no published port. Stage 1 works without the network by design, and in this stack it
  cannot reach it: a request from its container to the registry times out (tested).
- **Volume.** `pgdata` holds the database. The services keep no file: every position of the
  pipeline is a row in the database, so a container can be removed and made again at any
  moment.
- **A health check tests the work, not the process.** `src/healthcheck.ts` asks what
  `GET /api/v1/health` asks: a collector that is alive but has not polled for five minutes is
  unhealthy.
- **Stop.** Every process handles SIGTERM: it ends its transaction and closes its
  connections. All services of the stack stop in one second with exit code 0 (measured).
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
| Final stage | copies `node_modules` (runtime only), `migrations/`, `src/`, the bundle |
| User | `node`, not root |
| Port | `EXPOSE 8090` (the web service; the others open none) |
| Settings | environment variables only; no value is written into the image |
| Layer order | dependencies before the source: a change of the code reuses the layer of `node_modules` |
| `.dockerignore` | `node_modules`, `.git`, `.env`, tests, documentation, notes, the local bundle |
| Tag | the commit the image is built from (`IMAGE_TAG`); `latest` is not used |

Measured on 2 December 2026:

| | |
|---|---|
| Image size on disk | 285 MB, of which the base image is the largest part |
| Layers of the application | runtime dependencies 32.7 MB, source 2.3 MB, bundle 0.6 MB, migrations 0.1 MB |
| Dependencies with the development tools (not in the image) | 288 MB on the developer machine |
| Build without a cache | 12 s on the developer machine |
| Build with a cache after a code change | under 15 s |
| Cold start of the stack, to the first answer of the API | 11 s |
| Stop of all services | 1 s |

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
- **Continuous integration.** GitHub Actions runs the same checks on every push: types, lint,
  tests with a real PostgreSQL and coverage minimums, the bundle, browser tests.
- **Health.** `GET /api/v1/health` answers 503 when the collector has not polled for five
  minutes or stage 1 is far behind.
- **Backups.** A compressed dump of the database every night, the last 15 kept.
- **Operation.** Since 14 October 2026. One outage of ten hours on 5 November (an unattended
  reboot of an encrypted disk); no event was lost, the collector continued from its cursor.

## Requirements: containerisation

Minimum:

| Requirement | Status | Where |
|---|---|---|
| A Dockerfile for each service | one image for the seven services, with the reason | section *The image* |
| Correct layer order | done | dependencies, then source |
| `.dockerignore` | done | |
| Environment variables for all settings | done | `src/config.ts`, `.env.example` |
| Volumes for persistent data | done | `pgdata` |
| Ports with EXPOSE | done | 8090 |
| Image under 1 GB | done | 285 MB |
| Caches and temporary files removed | done | `npm cache clean`; the build stage is left out |
| No unnecessary tools in the image | done | no compiler, no development dependencies |
| Multi-stage build | done | three stages |
| No secrets in the image | done | |
| Non-root user | done | `USER node` |
| Versioned images, no `latest` in production | done | the commit as the tag |
| `docker compose up` starts all services | done | `compose.full.yml` |
| Dependencies between services | done | `depends_on` with conditions |
| Isolated networks | done | `data` (internal), `egress`, `edge` |
| Volume for the database | done | |
| Settings through `.env`, with `.env.example` | done | |
| README with start instructions, images, variables, diagram, resources | done | this page, `.env.example` |

Maximum:

| Requirement | Status | Evidence |
|---|---|---|
| Health check for each container | done | `src/healthcheck.ts`; `migrate` by its exit code |
| Resource limits | done in `compose.full.yml` | memory and CPU; production has none: the server has 7 GB for 0.5 GB of use |
| Graceful shutdown | done | SIGTERM handlers; exit code 0 in one second |
| Automatic restart | done | `restart: unless-stopped` |
| Structured logs | done | JSON lines |
| Separate Compose files per environment | done | development, full, production, logs overlay |
| Alpine base image | done | |
| Layer caching | done | section *The image* |
| Clean-up of old images | done | the deploy script keeps the current and the previous image |
| Custom base image | not done | the official Node image is enough |
| Secrets management (Docker secrets, vault) | not done | `.env` with restricted rights |
| Prometheus metrics | not done | the health endpoint and the counters in the database instead |
| Centralised logging | prepared, not switched on | `deploy/compose.logs.yml` |
| Debug mode | not done | |

## Requirements: cloud

The approved project description names a cloud deployment. The system is deployed on a
private server instead, so the minimum of the cloud criterion is met in part:

| Requirement | Status |
|---|---|
| A component on a cloud platform | **not done**: a private server |
| Reachable by a public URL | done: the read-only copy, through Tailscale Funnel |
| Documentation of the deployment | done: this page |
| A managed cloud service | **not done** |
| Secrets in a cloud-native store | **not done**: `.env` on the server |
| Architecture described, Git history | done |
| Reachable during evaluation, network rules | done: only the demonstration port is public; the database has no public port |
| No paid resources left running | done: none is used |
| Containers and orchestration | done: Docker Compose |
| Automatic restart | done |
| Centralised logs, failure alerts | **not done** |

Why not a cloud: the project has no hosting budget, and the database grows by about 1.2 GB a
month. The Compose files would run on a cloud virtual machine unchanged; `compose.full.yml`
needs only Docker.

## Known limits

- One server is one point of failure, and nothing outside it reports a failure.
- The deployment is started by a person; a push does not deploy.
- No image registry: the image is built on the server from the pushed commit.
- The public address works only while the private server is on.
