# Technical implementation

## Architecture

@fig:pipeline shows the processes of the pipeline. All start from one container image. Each is restartable at any moment: a stage moves its cursor in the same transaction as its results, so after a crash no event is lost or processed twice.

![Pipeline: collection, stage 1 without network requests, stage 2 with enrichment, storage and dashboard](assets/pipeline.svg){#fig:pipeline}

The collector polls the change feed of the registry from its saved position and stores each event with the interval in which it can have appeared: about five seconds in normal polling, the whole outage after downtime. Stage 1 scores every event from the event and the journal alone, in four lanes: temporal (bursts of publications of a package, a scope or a name cluster), nominal (names that look like one of the 10 000 most popular packages), revision (jumps of the document revision, dormant packages that wake up) and a watchlist of the top 1 000. Stage 2 enriches the candidates from five public sources under an hourly budget per source: the package document of the registry, ecosyste.ms, deps.dev, the GitHub REST API and RDAP.[^th-5][^th-2] A source that does not answer removes one group of features, and the event card says so. The web process serves the REST API, the WebSocket stream and the dashboard. Two helpers run once a day: the list of popular names, and maintenance of partitions and retention. A seventh service, `migrate`, brings the database to the current structure and exits.

## Scoring

The score is a weighted sum of the features that fired, not a trained model: there is no labelled corpus, and an analyst must be able to check every verdict by hand. Provenance attestation is recorded and has no weight, because the reference incidents carried valid attestations.[^th-6][^th-8] An event is a candidate when its preliminary score is at least 2 or its package is on the watchlist. A candidate becomes an alert when its final score is at least 4 and the stage-2 features weigh at least 2; for a watchlist package the stage-2 evidence alone is enough, a rule added after the replay of the ChainDrop wave. The package must still be in the registry, and one package gives one alert in six hours. Stage 2 compares a publication with the state of the package ten minutes before the first version of the burst, so the versions of the same burst are not the baseline. Each result stores the identifier of the engine: its version and a hash of its parameters. @app:scoring lists every feature with its condition, weight and reason, and gives the algorithm.

## Integration with external sources

The system has no data of its own. Five public services give it every fact, each with its own way of access and its own limit: the registry and ecosyste.ms take anonymous requests, GitHub takes a bearer token and allows 60 requests an hour without one, RDAP redirects to the registry of a domain.[^th-16][^th-3][^th-4] One client wraps them behind a token bucket per source. A request outside the budget is not sent, and the skip is recorded on the event and in an hourly table. When GitHub announces its limit in the answer headers, the client pauses that source until the reset time. Only the package document of the registry is necessary: when it does not come, the candidate is retried five times with a delay that doubles, then stored as failed, so the queue does not stall. RDAP answers are kept for 30 days. The state of a repository comes from ecosyste.ms, which mirrors it, so the scarce GitHub budget is kept for one check: whether the commit of a version exists.

In thirty days the pipeline sent 487 000 requests: 246 000 to the registry, 116 000 to ecosyste.ms, 84 000 to deps.dev, 39 000 to GitHub and 1 400 to RDAP. The share of failed requests was between 0.01 % and 2.8 % by source, and no request was skipped by a budget.

## Technology stack

@tab:stack lists the technologies and the reason for each choice. A message broker, a machine-learning library and a scheduler are absent: the journal is the queue, verdicts must be explainable, and every worker is a loop with its own cursor.

Table: Technologies and their justification {#tab:stack}

| Layer | Technology | Why |
|---|---|---|
| Runtime | Node.js 24, TypeScript | the subject is npm; Node runs TypeScript itself, so there is no build step on the server |
| Database | PostgreSQL 18; Drizzle ORM in the API | one transactional store with partitions and `NOTIFY` |
| API | `node:http`, `ws`, OpenAPI 3.1 | 16 operations and one stream; contract first |
| Front-end | Preact 11, htm, esbuild | a small runtime; a chunk per route |
| Tests | `node:test`, GitHub Actions | 212 tests, 44 on a real database, 4 browser scenarios |
| Delivery | Docker, Compose | one image, seven services |

## Back-end

**Context.** The back-end must take about 100 000 registry events a day without losing one, score each cheaply enough for real time, and spend a bounded number of external requests on the few events that deserve it. A feed event carries only a package name and a revision.

**Decision.** Each process has three layers. Presentation (`api/router.ts`, `validate.ts`, `serialize.ts`) holds no SQL and no scoring. Business logic (the stage-1 engine, the stage-2 analysers, the alert rule) is pure functions: no database, no HTTP, the clock as an argument. Data access is the only place that touches the database: the API reads through Drizzle ORM over a typed schema, and the pipeline writes batches in plain SQL with the cursor in the same transaction. The typed schema is compared with the real columns by a test. Every failure of a request is one error type turned into a documented status code by one handler; a worker that fails repeats its step after a delay that doubles. Logs are one JSON object per line. Stage 2 takes candidates from a queue in the database: watchlist first, then by preliminary score.

**Alternatives.** One process was rejected: a crash in enrichment would stop collection. A message broker between the stages was rejected: the journal is already an ordered, durable queue that can be queried. A web framework was not used: the API has sixteen operations, and the project implements routing, validation, authentication, error handling and logging itself; a framework would add a dependency chain to a system whose subject is supply-chain risk.

**Result.** Exactly-once processing without a broker: a restart test with 200 000 events and 86 forced stops lost and repeated none. Stage 1 replays a month of events in 45 seconds. Unit tests cover 76 % of the back-end, 84 % with the database tests.

## Front-end

**Context.** An analyst wants the stream now: a live feed and a card that explains a score. A page can stay open for a day, so the list must stay light with tens of thousands of rows.

**Decision.** A single-page application on Preact 11 with htm (@fig:feed).[^th-10] In development the modules run unbundled through an import map; for production esbuild builds a bundle with one chunk per route (84 KB first load). Pages ask two services for data: one function wraps every REST request, one WebSocket serves the application. The live feed is a virtualised list: only the visible rows are in the document. On reconnect the client reads over REST what it missed. What a stream message changes in the feed is decided in a module without DOM and network, tested for every pair of filter and message. Forms validate before they send; an error boundary, one observer of failed requests and toasts handle errors; every block that loads data shows a placeholder. The types of the API data are generated from the contract, and the compiler checks the modules that use them.

**Alternatives.** Server-rendered pages, the first version, could not update in place. React with a state library gives the same model at a larger runtime; each store has one module that writes to it, so no state library is necessary.

**Result.** The expert review of this criterion found one defect in the filtered feed. It is fixed, and a browser test now covers it.

![Live feed: a virtualised list with filters and stage results that arrive in place](assets/images/feed.png){#fig:feed}

## Adaptive UI

**Context.** An analyst who gets an alert often opens it on a phone, and the two pages that matter there are the densest: the feed and the event card.

**Decision.** One responsive layout driven by design tokens and media queries, with no separate mobile build (@fig:phone). Lengths are in `rem`. On a phone the main navigation moves to a bar at the bottom edge, feed rows take two lines and a wide table scrolls inside its panel. A tablet keeps the header navigation and two-column grids; large screens get a wider column. On a touch screen every link, button and field is at least 44 px. The viewer can choose a light or a dark palette and a text size up to 125 %. Each colour token is defined once with both values, so the palettes cannot drift apart. A state never relies on colour alone.

![Overview and event card on a phone, 390 px wide](assets/images/phone.png){#fig:phone}

**Alternatives.** A CSS framework was rejected: the design system is 62 colour tokens and about twenty components in one stylesheet. Hiding columns on a phone was rejected: the features and the score are the information.

**Result.** A script checks ten pages at nine sizes: no horizontal page scroll, the navigation in view, no touch target under 44 px. The text contrast is at least 4.5:1 in both palettes for 72 pairs of text and background.[^ba-29]

## Database

**Context.** The processes share only the database. It keeps the journal, which is also the work queue and the background of the evaluation, the stage results, evidence snapshots with personal data, the history of maintainers and the verdicts.

**Decision.** PostgreSQL 18, 17 tables in three layers: raw journal, stage results, counters (the logical schema is in @app:technical-diagrams). The journal is partitioned by month.[^th-9] Every unit of work, a feed page with its position or a batch with its stage cursor, is one transaction. Integrity is declarative: 5 foreign keys, 30 CHECK constraints, 6 triggers. The database itself creates partitions, keeps the audit trail of verdicts, reduces an e-mail address to its domain, applies the exclusion list and the retention periods.[^ba-28] Three roles, for the pipeline, the dashboard and reports; none is a superuser.

**Alternatives.** An unpartitioned journal was rejected: partitions bound the index size, and a time filter reads one or two. A document store for snapshots was rejected: JSONB keeps a snapshot in the transaction of its score.

**Result.** A foreign key into the partitioned journal must hold the partition column, so a result row copies the event time, and the foreign key rejects a copy that differs. The migrations ran on a copy of production in 91 seconds for 3.17 million events.

## API documentation

**Context.** The dashboard and the evaluation scripts read the server through HTTP and a WebSocket. They need a contract that cannot drift from the implementation.

**Decision.** The API is written first as an OpenAPI 3.1 document, a TypeScript object in the code, and implemented against it.[^th-7] The server serves this object unchanged, and Swagger UI renders it. It describes 16 operations, 18 schemas, cursor pagination, the bearer scheme of the write operations and every error answer. Each answer has an example; the answers of the read operations are captured from a running server. A getting-started guide, three tutorials, reference pages and a changelog complete it.

**Alternatives.** A specification generated from annotations was rejected: it needs a framework, and the contract would follow the code.

**Result.** Tests call every operation through the router on a real database: the status must be a documented one and the body must fit its schema. This test found a defect that reading had missed.

## Containerization

**Context.** The pipeline must run unattended for the whole observation period, and a reviewer must be able to start it without installing anything but Docker. The project has no hosting budget.

**Decision.** One multi-stage image on `node:24-alpine`, 294 MB, runs as a non-root user and holds no secret; a target of the Dockerfile sets the command of each service. One Compose file starts the whole system: the database with a volume and seven services on three networks. The database network has no route to the internet, and stage 1, which works without the network by design, is attached to it alone. Every container has a health check that tests the work, not the process: a collector that is alive but silent for five minutes is unhealthy. An image is tagged with its commit. Production runs the same image on one private server with the PostgreSQL of the host; a second web service, read-only and with pseudonyms for account names, has a public address.

**Alternatives.** A cloud virtual machine, the plan of the project description, was not used: there is no budget, and the database grows by 1.2 GB a month. Seven Dockerfiles were rejected: the services are one codebase, and a target for each service builds the shared layers once.

**Result.** The stack starts in 11 seconds and stops in one second with exit code 0. The system has run since 14 October 2026. In the first 32 days the collector did not poll for 4.6 % of the time: one outage of ten hours and many short gaps. It read the events of each gap afterwards from its saved position, so no event is missing, but these events carry a wide time interval and the temporal features ignore them.

## Deployment

A deployment is one command on the developer machine. It runs every check of the project, pushes the commit to the server, builds the image there and restarts the stack; the previous image stays for a rollback. GitHub Actions runs the same checks on every push: types, lint, tests with a real PostgreSQL and coverage minimums, and browser tests. Secrets are only in a file on the server. The deployment diagram and the list of containers are in @app:technical-diagrams, the steps to run the system in @app:user-guide.[^th-1]

## Evaluation

The evaluation answers the two research questions of the introduction: Hypothesis 1 is tested against KPI-4 and KPI-6, Hypothesis 2 against KPI-2 and KPI-3. The method is replay: the versions of a documented incident are inserted into 31 days of recorded registry events, at ten random moments, and pass through the real engines.[^th-13][^th-17] The delay is the same in all ten runs: the moment of insertion does not change it. The baseline is enrichment of every event. The success criteria are the KPIs of the requirements, set before the measurement. @tab:results gives the outcome; four waves of three incidents of 2025 were never used for tuning.[^th-23][^th-25][^th-26] One row gives the 16 days after the replay period: the stage-1 engine had not changed since 19 October and the stream changed: a few monorepo scopes began to publish series of versions many times a day, the feature for a burst of one package fired almost twice as often, and 15 scopes gave 43 % of the candidates. Two more measurements use the live system: every alert of a random sample was judged from its card by one analyst, the author, and the alerts were compared with the malware advisories published later. Of 1 948 packages named in a malware advisory in the period, 1 629 are in the journal, and 30 of these had raised an alert (1.8 %), a median of 16 hours before the advisory; about 50 of the missed packages had the pattern of a compromised publisher.[^th-20]

Table: Results of the evaluation {#tab:results}

| Measure | Result |
|---|---|
| node-ipc, reference incident | alert in 10 of 10 runs, after 2.5 minutes |
| ChainDrop, reference wave (432 of the 444 packages, still in the registry) | 10 of 10; first alert after 6.6 minutes; 39 % of the packages |
| Shai-Hulud, two held-out waves | 10 of 10; first alert after 132 and 10.4 minutes, over the target of 10; about 1 % of the packages |
| nx, chalk/debug, held out | no alert |
| Events that become candidates, replay period (31 full days, 15 October – 14 November) | 2.5 % as a mean; above 3 % on 6 days |
| External requests, replay period | 10 400 a day against 422 000 for enrichment of every event of that period (97.5 % fewer); above 15 000 on 3 days |
| Alerts on the background, replay period | 34 a day |
| The same three measures in the next 16 days (16 November – 1 December) | 4.6 %; 19 200 requests a day; 60 alerts a day |
| Confirmed in a random sample of 120 alerts | 6 (5 %; 95 % interval 2–11 %); 4 of the 6 are one event |

A stricter alert threshold does not raise this share: the six confirmed alerts have final scores of 4 to 5.5, so a threshold of 6 leaves 5.7 alerts a day and none of the six (@tab:sensitivity in @app:scoring).

## Summary

The implementation follows the requirements except the operations stories (central logs, external check). The minimum requirements of six technical criteria are met, with the deviations of @app:checklists and with containerisation in place of the planned cloud deployment. The evaluation answers the research questions in part: the first stage removes more than 95 % of the enrichment cost and the reference incidents are found in minutes, but a quiet malicious version of an established package is not found, and after the replay period the share of candidates rose above the target.
