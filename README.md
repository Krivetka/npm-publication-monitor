# npm Publication Monitor — back-end

This branch holds the application and, of the project documents, those of the back-end
criterion: this page, the API documentation and the database documentation. The whole project
is on the branch [main](https://github.com/Krivetka/npm-publication-monitor/tree/main).

The server side of the npm Publication Monitor: a pipeline that reads every publication of the
npm registry, scores it in two stages and serves the result through a REST API and a
WebSocket stream.

| | |
|---|---|
| Where the criterion is implemented | `src/` without `src/web/static/` (the client) |
| Runtime | Node.js 24, TypeScript run by Node itself (type stripping), no build step |
| Database | PostgreSQL 18; Drizzle ORM in the API layer, `postgres` driver |
| Processes | seven, from one image: `collector`, `stage1`, `stage2`, `popular`, `maintenance`, `web`, `web-demo` |
| API description | OpenAPI 3.1: [documentation/api/](documentation/api/README.md), Swagger UI at `/npm/api/docs` |
| Database design | [documentation/database/](documentation/database/README.md) |
| Tests | `test/*.test.ts`; `npm run check` runs everything |
| How to run | short form below, the full form in [Running](#running) |

```sh
docker compose -f compose.dev.yml up -d --wait && cp .env.example .env
npm ci && npm run migrate && npm run db:seed
npm run web                       # the API and the dashboard: http://127.0.0.1:8090/npm/
npm run collector                 # likewise: stage1, stage2, popular, maintenance
npm run check                     # every check: types, lint, all tests with coverage, browser tests
```

## What the back-end does

```mermaid
flowchart LR
  feed[(npm registry<br/>change feed)] --> collector
  collector -->|event + cursor,<br/>one transaction| db[(PostgreSQL)]
  db --> stage1[stage 1<br/>no network]
  stage1 -->|prescore, candidate| db
  db --> stage2[stage 2<br/>enrichment]
  stage2 <-->|budget per source| ext[(registry, ecosyste.ms,<br/>deps.dev, GitHub, RDAP)]
  stage2 -->|final score, evidence, alert| db
  popular[popular] -->|top 10 000 names| db
  maintenance[maintenance] -->|partitions, retention| db
  db -->|NOTIFY| web[web: REST + WebSocket]
  web --> client([dashboard, scripts])
```

- **collector** reads `replicate.npmjs.com/registry/_changes` with a cursor. The events of a
  page and the new cursor are written in one transaction, so a crash loses nothing and
  repeats nothing (a restart test: 200 000 events, 86 forced stops, 0 lost, 0 duplicated).
- **stage 1** scores each event without a network request: publication bursts, look-alike
  names against the 10 000 most popular packages, revision anomalies, a watchlist. About
  2.5 % of the events become candidates.
- **stage 2** enriches a candidate from five external sources under an hourly budget per
  source, compares publisher, manifest and versions with the history of the package, stores
  the evidence and decides on an alert.
- **web** serves the API and the stream. It only reads the tables of the pipeline and writes
  one table, the verdicts of the analyst.

## Architecture: layers

The code has three layers, with the process shells and the clients of the external sources
around them. A layer calls only the layer below it.

| Layer | Role | Files | Rule |
|---|---|---|---|
| Presentation | HTTP and WebSocket: routing, parameters, status codes, JSON | `api/router.ts`, `api/validate.ts`, `api/serialize.ts`, `api/ws.ts`, `api/static.ts`, `web/main.ts` | no SQL, no scoring |
| Business logic | what an event means: features, scores, the alert rule, pseudonyms | `stage1/engine.ts`, `stage1/rate.ts`, `stage1/nominal.ts`, `stage2/registry.ts`, `stage2/external.ts`, `stage2/enrich.ts`, `stage1/params.ts`, `stage2/params.ts`, `collector/gaps.ts`, `api/demo.ts`, `lib/` | pure functions and classes: no database, no HTTP; the time is an argument |
| Data access | queries, transactions, cursors, notifications | `api/queries.ts` (Drizzle ORM over `db/schema.ts`), `db/status.ts`, `collector/store.ts`, `stage1/store.ts`, `stage2/store.ts`, `maintenance/run.ts`, `db/` | the queries and the transactions |
| Process shell | the loop of a worker: read a batch, call the logic, store, wait, retry | `*/main.ts` | wiring and the schedule of retries; no SQL |
| Integration | clients of the external sources with budgets and usage accounting | `collector/feed.ts`, `stage2/sources.ts`, `popular/source.ts` | the calls of the external sources |

The business logic takes its inputs as values and returns values. That is why stage 1 can be
replayed over a month of recorded events in 45 seconds for the evaluation, and why its tests
need no database.

Exceptions to the table: `popular/source.ts` both downloads the list and stores it, and
`healthcheck.ts` asks the database or the web process directly. `lib/` also holds what the
processes share: the names of the notification channels, durations, the health rule, the stop
on a signal and the repeat of a failed write.

## SOLID

| Principle | Where it shows |
|---|---|
| Single responsibility | one process per task; inside a process one file per layer (`engine.ts` scores, `store.ts` stores, `main.ts` loops). `router.ts` routes, `validate.ts` checks input, `serialize.ts` shapes output |
| Open/closed | a new stage-1 or stage-2 feature is a new function and a new line in the parameters (`params.ts`) and in the catalogue (`api/catalogue.ts`); the scoring sum, the storage and the API do not change. A new external source is a new entry of `SOURCES` with its budget |
| Liskov substitution | the logic depends on small interfaces, and a test passes another implementation: `enrichCandidate()` takes the source client and the domain cache as arguments, and the tests give it fake ones; the engines take the time as an argument |
| Interface segregation | a function gets only what it uses: `createApi({ sql, base, analystToken, headers })`, `checkBearer(header, token)`; the database roles follow the same idea (the web role cannot write the tables of the pipeline) |
| Dependency inversion | the database handle, the source client, the token and the clock are passed in from `main.ts`; no module of the logic imports a connection or reads the environment. The configuration is read in `config.ts`, with the addresses of the external sources; only the log level is read by `log.ts` itself |

Limits: the code is functions and a few classes, not class hierarchies, so Liskov
substitution is shown by interchangeable arguments, not by inheritance.

## Framework

The server uses the platform itself: Node.js 24 with its `node:http` server, the `ws`
library for the WebSocket, Drizzle ORM and `postgres` as the database driver. No web framework
is used.
The API is sixteen operations behind one router of two hundred lines; a framework would add a
dependency chain to a system whose subject is supply-chain risk. What a framework would give
is implemented and tested in the project:

| Framework feature | Implementation |
|---|---|
| Routing | `api/router.ts` |
| Serialisation and data binding | `api/validate.ts` (every parameter and body, with limits) and `api/serialize.ts` (rows to the documented shapes); the shapes are the OpenAPI contract `api/openapi.ts` |
| Authentication and authorisation | bearer token for the two write operations, compared in constant time (`checkBearer`); three database roles with different rights; a read-only public mode |
| Error handling | one `ApiError` type and one handler (see below) |
| Logging | `log.ts`, structured JSON |

## Database access and ORM

The database is PostgreSQL 18. The rules of the data are in the database itself: foreign
keys, 30 CHECK constraints, triggers, three roles, monthly partitions
([documentation/database/](documentation/database/README.md)).

**The API uses Drizzle ORM.** `db/schema.ts` describes the tables the API reads as typed
objects, and `api/queries.ts` builds the queries of twelve of the sixteen operations from them:

```ts
// api/queries.ts: the journal events of one package, newest first
const rows = await events(db)                       // feed_event ⟕ stage1_result ⟕ stage2_result ⟕ finding
  .where(and(eq(e.package, name), excludeSeq !== undefined ? ne(e.seq, excludeSeq) : undefined))
  .orderBy(desc(e.seq))
  .limit(limit);
```

The compiler checks column names and types, and the result type of a query follows from the
selection. Two statistics queries that have no table form (a series of days, sums next to
counts) use typed SQL fragments of the same ORM. Every value is a bound parameter.

Four operations read through plain SQL in `db/status.ts`: the status, the health and the two
time series (per hour, per minute). They use generated series and estimates of the planner,
and the health check of the containers runs the same status query without the ORM.

**The migrations stay plain SQL** (`migrations/*.sql`). They hold what an ORM schema cannot
say: partitions, CHECK constraints, triggers, roles. A test compares `db/schema.ts` with the
columns of a database made by the migrations (names, types, nullability), so the two cannot
drift apart.

**The pipeline writes plain SQL** through the `postgres` driver (`*/store.ts`): batches with
`unnest` and `on conflict`, the cursor of a stage in the same transaction, `LISTEN/NOTIFY`,
calls of database functions. An ORM has no form for these, and the evaluation must read
exactly the SQL that ran. These queries are tagged templates: every value is a bound
parameter there too. The ORM has its own small connection pool, because its driver changes
how a connection parses dates.

The ORM came late (2 December 2026). The old query layer and the new one were run side by
side on the same data: 35 answers of all operations were equal byte for byte.

## Error handling

| Where | Mechanism |
|---|---|
| API | a failure of a request is an `ApiError(status, message)`; one `catch` in `router.ts` turns it into `{"error": "…"}` with the right status (400, 401, 403, 404, 405, 413) and the headers of the error (`Allow`, `WWW-Authenticate`). Anything else is caught in `web/main.ts`, logged with the address, and answered as 500 `internal error` without details. A request target that is not a URL is answered with 400, also on the WebSocket upgrade |
| Workers | the loop of each process catches a failure, logs it and repeats the step after a delay that doubles up to a limit (`lib/backoff.ts`); the cursor moves only with a committed transaction, so a repeat cannot skip or double an event |
| External sources | a failed or refused request is counted (`source_usage`), a rate-limit answer of GitHub pauses that source until its reset time, and the event is deferred and retried up to a fixed number of attempts; then it is stored with the kind `error`, not lost |
| Database | a statement timeout for the web role; constraints and triggers refuse wrong data whatever the code does |

## Logging

`log.ts` writes one JSON object per line to standard output: time, level, message and named
fields (`seq`, `source`, `attempt`, `delayMs`, `err`). Docker keeps the lines
(`docker compose logs`), with rotation. The level comes from `LOG_LEVEL`. Each process logs
its start with its settings, each failure with the place and the retry delay, and the web
process logs every request at the debug level. A ready overlay ships the lines to Loki
(`deploy/compose.logs.yml`); it is not switched on.

## Deployment

The system runs since 14 October 2026 on a private server: Docker Compose, one image, seven
services with `restart: unless-stopped`; the database is the PostgreSQL of the host with a
nightly backup. `sh scripts/deploy.sh` runs every check, pushes the repository to the server
and rebuilds the stack there. Secrets are only in the `.env` of the server.

The service `web-demo` is the same dashboard for the public address: it runs with
`PUBLIC_DEMO=1`, so npm account names leave it as pseudonyms and the write operations answer
403 (`api/demo.ts`). Only its port is published to the internet. The address is in the
letter to the reviewer, not in the repository.

`GET /api/v1/health` answers 503 when the collector has been silent for five minutes.

## Tests and coverage

```sh
npm test                 # unit tests; the database tests run when TEST_DATABASE_URL is set
npm run test:coverage    # the same with the coverage report and its minimums
npm run check            # everything, nothing skipped; the same list runs in GitHub Actions
```

| Kind | Files | What |
|---|---|---|
| Unit, business logic | `stage1-engine.test.ts`, `stage1-units.test.ts`, `stage2-registry.test.ts`, `stage2-external.test.ts`, `stage2-alert.test.ts`, `feed.test.ts`, `api.test.ts`, `api-demo.test.ts`, `web.test.ts` | engines, features, the alert rule, budgets, the feed client, validation, serialisation, pseudonyms |
| Database (integration) | `db.test.ts` | constraints, triggers, roles, retention, on a database made by the migrations |
| HTTP (integration) | `api-http.test.ts` | every operation of the specification through the router against a real database: the status must be a documented one and the body must fit the documented schema; the ORM schema against the columns of the database; the public demonstration mode |
| Contract | `api-contract.test.ts`, `api-types.test.ts` | the specification file, its examples, the generated client types |
| Browser | `test/e2e/` | four scenarios through the real web process |

Coverage (`scripts/coverage-all.mjs`; a file that no test loads counts as not covered):

| Scope | Lines | Covered | Share |
|---|---|---|---|
| Back-end, all tests (unit, database, HTTP) | 6 344 | 5 324 | **83.9 %** |
| Back-end, unit tests only (no database) | 6 341 | 4 686 | **73.9 %** |
| `stage1/` (engine, lanes, parameters) | 950 | 774 | 81.5 % |
| `stage2/` (analysis, sources, enrichment) | 1 227 | 988 | 80.5 % |
| `api/` (router, validation, serialisation, queries, pseudonyms) | 2 836 | 2 643 | 93.2 % |

"Back-end" is every folder of `src/` except the client (`web/static`) and the replay harness
of the evaluation. Measured on 3 December 2026, after the older server-rendered pages and
their tests were removed. The count includes the two files of the API contract
(`api/openapi.ts`, `api/examples.ts`: 1 580 lines of data that count as covered when loaded);
without them all tests cover 78.6 % and the unit tests alone 65.2 %. The modules that hold the
decisions are in the rows of `stage1/` and `stage2/`: 76.6 % and 76.2 % with unit tests alone. The run fails when the back-end is below 70 %
or when one of the modules that hold decisions is below its own minimum: `stage1/engine.ts`
97.3 % (minimum 90), `api/validate.ts` 100 % (90), `api/demo.ts` 100 % (95). The uncovered
lines are mostly the process shells and the two modules of the `popular` process.

## Requirements of the criterion

Minimum:

| Requirement | Status | Where |
|---|---|---|
| Modern server-side framework | Node.js 24 without a web framework; the framework features are implemented | section *Framework* |
| Database for the state | done | PostgreSQL 18 |
| ORM | done for the API (Drizzle ORM); the pipeline writers use SQL, with reasons | section *Database access and ORM* |
| Layered architecture | done | section *Architecture* |
| SOLID | done, with the stated limits | section *SOLID* |
| API description | done | OpenAPI 3.1, Swagger UI, [documentation/api/](documentation/api/README.md) |
| Global error handling | done | section *Error handling* |
| Structured logging | done | `log.ts` |
| Production deployment, reachable by external users | done | private server; public read-only address through `web-demo` |
| Unit tests of the business logic, coverage at least 70 % | done | table above; the minimum is enforced by `npm run test:coverage` |

Constraints:

| Constraint | Status |
|---|---|
| No paid libraries | six runtime dependencies, all open source |
| No vulnerable packages | `npm audit`: 0 vulnerabilities (3 December 2026); CI runs `npm audit` for the runtime dependencies and scans the image on every push |
| Version control | Git |
| JSON | every answer and every message |
| Secrets outside the repository | `.env` on the server; `.env.example` has sample values and no secret (the password `dev` is the one of the development database); a scan runs before every publication |
| Deployable from the repository | `docker compose -f compose.full.yml up -d --build`; no manual step. The production file uses the database of the host, which is set up once (`deploy/db-roles.sql`) |
| No own cryptography | token comparison with `crypto.timingSafeEqual`; pseudonyms with SHA-256 of `node:crypto` |
| No stubs | every answer is read from the database; the HTTP tests run against a real database |

Maximum:

| Requirement | Status | Evidence |
|---|---|---|
| CI/CD | in part | GitHub Actions runs every check on each push (`.github/workflows/checks.yml`); the deployment is a script, not a pipeline step; no image registry |
| Microservices | in part | seven processes with one task each, started and restarted separately; they share one image and one database |
| Asynchronous communication | done without a broker | the journal table is the queue; the stages follow it with cursors; `LISTEN/NOTIFY` wakes the web process |
| Caching | in part | RDAP answers about e-mail domains are kept in the table `rdap_cache` for 30 days; the list of popular names is made once a day and held in memory by stage 1; no Redis |
| Monitoring | in part | health endpoint with the state of each stage, hourly counters per source in the database, the status tiles of the dashboard; no Prometheus |
| Log management | in part | structured logs; the Loki overlay is prepared, not switched on |
| Request tracing | not done | the event `seq` is the key that joins the log lines of all processes, but there is no correlation id per HTTP request |
| Alerting | not done | |
| Quality gates | done | types, lint, tests and coverage minimums must pass in CI and before a deployment |

## Known limits

- No web framework (see above). The ORM covers the API layer, not the pipeline writers.
- One shared token protects the two write operations; there are no user accounts.
- A pseudonym of the public copy is a cut SHA-256 of the account name without a secret. It
  keeps a name off the page; it does not hide it from a reader who tries known names.
- The deployment is started by a person with one command; it is not triggered by a push.
- The process shells (`*/main.ts`) have no unit tests: they are loops around tested functions
  and are exercised by the running system and by the restart test of the collector.
- The public address depends on the private server being switched on.

## Running

Production: Docker with Compose v2 and PostgreSQL 18 on the same host (containers in host network mode).

```sh
cp .env.example .env        # DATABASE_URL[_ADMIN|_WEB], GITHUB_TOKEN, ANALYST_TOKEN
docker compose up -d --build
docker compose logs -f collector stage1 stage2
# optional centralised logs (Grafana Cloud Loki credentials in .env):
docker compose -f docker-compose.yml -f deploy/compose.logs.yml up -d
```

Deploying to the server from the developer machine: `sh scripts/deploy.sh` (remote and host in an untracked `.deploy.env`).

Local development (Node 24):

```sh
npm ci
cp .env.example .env
docker compose -f compose.dev.yml up -d --wait   # Postgres 18 on 127.0.0.1:55432
npm run migrate                                  # schema, reference data, access rights
npm run db:seed                                  # optional: a small set of test data
npm run collector                                # likewise: stage1, stage2, popular, web, maintenance
npm run typecheck && npm test                    # without TEST_DATABASE_URL the database tests are skipped
npm run check                                    # every check, nothing skipped: the list of CI (needs the database and a browser)
```

The web process listens on `127.0.0.1:8090`; expose it with `deploy/nginx-npm-monitor.conf` or an SSH tunnel.
