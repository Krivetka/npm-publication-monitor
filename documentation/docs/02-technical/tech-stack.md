# Technology stack

Table: Technologies and their justification

| Layer | Technology | Why this one |
|---|---|---|
| Runtime | Node.js 24 | the subject is npm; built-in `fetch`, `node:test` and native TypeScript type stripping remove every build step |
| Language | TypeScript 7, `tsc --noEmit` | static types over registry JSON of many shapes; the source that runs is the source that is tested |
| Database | PostgreSQL 18, postgres.js, Drizzle ORM | one transactional store with native partitioning and `NOTIFY`; ORM in the API, SQL in the pipeline |
| API | `node:http`, `ws`, OpenAPI 3.1, Swagger UI (vendored) | 16 operations and one WebSocket need no framework; contract first |
| Front-end | Preact 11 + htm, esbuild; hand-drawn SVG charts | components without JSX; an 84 KB first load, a chunk per route |
| Tests | `node:test` | 200 tests (43 on a real database), 4 browser flows |
| Containers | Docker Engine 29, Compose v2 | one image, seven services, host network to reach the host PostgreSQL |
| Operations | Docker Compose, nginx, Tailscale (Funnel for the public copy), nightly `pg_dumpall` | no hosting cost |
| External data | npm feed and registry, ecosyste.ms, deps.dev, GitHub REST, RDAP | all public; ecosyste.ms gives repository state without GitHub quota |

Deliberately not used: a message broker (the journal table is the queue), a machine-learning library (no labelled corpus, explainability required) and a scheduler (every worker is a loop with its own cursor).
