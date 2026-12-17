# Checklists of the technical criteria {#app:checklists}

@tab:check-backend, @tab:check-frontend, @tab:check-adaptive, @tab:check-database, @tab:check-api and @tab:check-containers give the minimum requirements of each criterion and their state. The documents of the criteria in the repository give the evidence and the state of the maximum requirements; `evaluation/measurements.md` names the document behind each figure of part 3.

Table: Back-end, minimum requirements {#tab:check-backend}

| Requirement | State |
|---|---|
| Modern server-side framework | Node.js 24 without a web framework; the framework features are implemented in the project |
| Database for the state | done: PostgreSQL 18 |
| ORM | done for the API (Drizzle ORM); the pipeline writes in SQL |
| Layered architecture | done |
| SOLID | done, with stated limits |
| API description | done: OpenAPI 3.1, Swagger UI |
| Global error handling | done |
| Structured logging | done |
| Production deployment, reachable by external users | in part: a private server, not a cloud; a public read-only copy |
| Unit tests of the business logic, coverage at least 70 % | done: 76 % |

Table: Front-end, minimum requirements {#tab:check-frontend}

| Requirement | State |
|---|---|
| SPA on a modern framework | done: Preact 11 |
| Built with a bundler | done: esbuild |
| Architecture diagram, user flows, stack justification | done |
| Components, pages, services | done |
| Routing, at least 3–4 routes | done: 10 routes |
| Local and global state | done |
| Centralised requests, error handling, loading states | done |
| Reusable and layout components, custom UI | done |
| Forms, validation, tables, filtering and search | done: four validated forms |
| Responsive layout | done |
| Linter and formatter | done: Biome |
| Global error handler, messages for 401/403/404/500 | done |
| Loading state for every asynchronous operation | done |
| Unit tests for at least 3 components or services | done: 10 components, 5 modules |
| 1–2 integration or end-to-end tests | done: 4 scenarios |

Table: Adaptive UI, minimum requirements {#tab:check-adaptive}

| Requirement | State |
|---|---|
| Three device types | done |
| Correct display when resolution and orientation change | done: no horizontal overflow on 90 pairs of page and size |
| Relative units | done: lengths in `rem` |
| Works when the browser zoom or system settings change | done: 200 % zoom, text size 125 % |
| Fonts, icons and images scale without distortion | done |
| Interactive elements at least 44 px on touch screens | done |
| Contrast at least 4.5:1 | done: lowest 4.6:1 |
| Consistent palette and typography | done |
| Responsive grid | done |
| Main navigation always available | done |
| Mock-ups for three devices, component library, states | done; five of the nine pages have the three variants |

Table: Database, minimum requirements {#tab:check-database}

| Requirement | State |
|---|---|
| Data dictionary | done |
| Data integrity and transactions | done |
| Logical schema | done |
| DDL script | done: `schema.sql` and migrations |
| Modern relational DBMS | done: PostgreSQL 18 |
| Normalisation to the third normal form | done |
| Enough tables, different relationship types | done: 17 tables |
| Keys, constraints, meaningful types | done |
| Structure from migrations in Git | done |
| Test records with edge cases, scripts for reference tables | done |
| Roles without a superuser | done: three roles |
| Passwords only encrypted | done |
| No JSON without a designed model | done |

Table: API documentation {#tab:check-api}

| Item | State |
|---|---|
| OpenAPI 3.1 description of every operation, schema and error | done: 16 operations, 18 schemas |
| Interactive reference | done: Swagger UI |
| Example for every answer and request body | done: the read operations are captured from a running server, the write operations are written by hand |
| Guides, tutorials, changelog, versioning rules | done |
| The description cannot differ from the server | done: contract tests |

Table: Containerization, minimum requirements {#tab:check-containers}

| Requirement | State |
|---|---|
| A Dockerfile for each service | one Dockerfile with a target and an image for each service, with the reason |
| Correct layer order, `.dockerignore` | done |
| Environment variables for all settings | done |
| Volumes for persistent data | done |
| Ports with EXPOSE | done |
| Image under 1 GB | done: 294 MB |
| Multi-stage build, no build tools or caches in the image | done: three stages |
| No secrets in the image | done |
| Non-root user | done |
| Versioned images | done: the commit is the tag |
| `docker compose up` starts all services | done |
| Dependencies between services | done |
| Isolated networks | done: three networks |
| Settings through `.env`, with an example file | done |
| README with start instructions | done |
