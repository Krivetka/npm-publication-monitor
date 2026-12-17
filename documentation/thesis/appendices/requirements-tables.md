# Stakeholders, non-functional requirements and risks {#app:requirements-tables}

The tables state the requirements as they were set. The central logs, the external uptime check and the cloud ingress that they name were not implemented.

@tab:stakeholders lists the stakeholders with their interest, influence and involvement.

Table: Stakeholders, interest and influence {#tab:stakeholders}

| Role | Interest | Influence | Involvement |
|---|---|---|---|
| Supervisor | scope and method fit a bachelor project; honest evaluation | H | approves deviations from the description; reviews chapters |
| Reviewing expert and committee | a working system, requirements that can be verified, a clear defence | H | reads this document; attends the defence |
| Security analyst (primary user) | early warning with enough evidence to decide in minutes | M | reviews alerts, records verdicts |
| Package maintainer (secondary user) | a signal that their package was published unexpectedly | L | searches a package, reads its version history |
| Researcher / operator (the author) | a recorded background, deterministic engines, reproducible replays | H | builds, calibrates, operates, evaluates |
| External data providers (npm, ecosyste.ms, deps.dev, GitHub, RDAP) | fair use within rate limits and terms | M | passive; protected by the quota layer |

The actors of the use cases are the *security analyst*, the *package maintainer* and the *researcher/operator* (drawn as two actors, researcher and operator, in @fig:use-cases), and two system actors: the *npm registry* (change feed and package documents) and the *external sources* (ecosyste.ms, deps.dev, GitHub, RDAP). A third system actor, an *uptime check* that polls the health endpoint, was planned and not implemented, so it is not drawn.

Two composite personas come from the document analysis and the supervisor sessions; no interviews were held.

*Marta, application security engineer* at a 40-person company with 1 900 packages in the lock file. She has 15 minutes a day for supply-chain news and no budget for a commercial scanner. She wants only the alerts on the packages she depends on, enough evidence to decide in five minutes, and a way to mark what she has already checked: at most three decisions a day (KPI-5 b).

*Ilya, maintainer* of a library with 300 000 weekly downloads published only through GitHub Actions. He wants to be told that a human account published his package after months of CI-only releases, and to see the whole version history on one page when a user asks "was this release yours?".

@tab:constraints lists the assumptions and constraints with their consequences for the design.

Table: Assumptions and constraints {#tab:constraints}

| Kind | Statement | Consequence |
|---|---|---|
| Deadline | the BA block by 30 October 2026, the full thesis by the programme's deadline; an observation period of weeks, not months | evaluation uses replayed incidents on the recorded background, not a long-term incident count |
| Resources | one developer; one always-on home node; no hosting budget | one container image, one database; hybrid cloud (ingress, logs, uptime check in managed services) |
| Access to data | the change feed and package documents are public; the feed event carries only the package name and a document revision | version rules run on stage 2, where the package document is fetched |
| External APIs | GitHub 5 000 requests/h with a token, ecosyste.ms and deps.dev unmetered but rate-limited, RDAP per registry | a token bucket per source; a skipped request is recorded on the event |
| Assumption | every publication produces at least one feed event; the `time` field keeps the dates of purged versions (verified on node-ipc and on the 2025 versions of nx, debug, chalk and @ctrl/tinycolor); incident write-ups give timings to the minute | replay scenarios can be built from public write-ups and the registry's own dates |

@tab:alternatives compares the chosen solution with the two alternatives that were considered.

Table: Alternatives considered and the rationale for the choice {#tab:alternatives}

| Alternative | How it would work | Why it was not chosen |
|---|---|---|
| A. Content scanning of every new tarball | download every published version, run GuardDog-style rules, alert on patterns | duplicates the registry's gate, which the 2026 incidents passed; blind to a compromised publisher; 18–27 GB of traffic a day |
| B. Polling a fixed list of important packages | poll the package documents of the top-N packages and compare versions | misses new packages, typosquats and worm propagation across namespaces; N = 10 000 at a 5-minute period costs ≈ 3 million requests a day |
| **Chosen: metadata stream with two-stage filtering** | read the change feed once, score every event from the journal, enrich 2–3 % of events under quotas, keep evidence | covers the whole registry for one feed connection; metadata exposes the attack classes the gate misses; enrichment cost bounded by the pre-filter; every verdict explainable |

@tab:nfr states the non-functional requirements with measurable indicators.

Table: Non-functional requirements with measurable indicators {#tab:nfr}

| ID | Area | Requirement | Indicator and value | Linked KPI / story |
|---|---|---|---|---|
| NFR-1 | Durability | no event lost or duplicated across restarts and outages | cursor and events written in one transaction; idempotent inserts; a restart test shows the same event count as the feed | KPI-1, US1.1 |
| NFR-2 | Performance | stage 1 keeps up with the feed with a margin | stage 1 sustains ≥ 1 000 events/s on the target node (> 700× the measured 1.4 events/s); a batch of 1 000 journal events is scored in ≤ 1 s | KPI-2, US2.4 |
| NFR-3 | Latency | an alert is visible soon after the publication | ≤ 10 minutes from the first event of a wave to the alert on the dashboard (settle time 60 s included) | KPI-6, US4.2 |
| NFR-4 | Availability | unattended operation with automatic recovery | processes restart after a reboot (`restart: unless-stopped`); health endpoint returns 503 when the collector is silent for 5 minutes; an external check polls it every minute | KPI-1, US5.1, US7.1 |
| NFR-5 | Capacity | the journal holds the whole observation period | 90 000–120 000 events a day for 90 days (≈ 11 million rows) in monthly partitions[^ba-36]; results stored only for hits | US1.3 |
| NFR-6 | Security | read access for analysts only, one authenticated write | the dashboard and the API are reachable only inside the deployment's private network or after authentication; the only write endpoint requires a bearer token; no secrets in the repository; parameterised SQL; a strict Content-Security-Policy | US4.3, US5.5, US7.3 |
| NFR-7 | Usability | an alert can be assessed without leaving the card | all features, values, thresholds, source answers and evidence on one page; ≤ 3 clicks from the alert list to a recorded verdict | KPI-5, US4.1, US4.3 |
| NFR-8 | Accessibility | the dashboard is usable on a phone and with a keyboard | feed and card functional at 390 px; every control a real button, link or input with a visible focus ring; alert state never by colour alone; contrast ≥ 4.5:1 for text | US6.1 |
| NFR-9 | Fair use | external sources are used within their terms | a token bucket per source with the published limits; an identifying `User-Agent`; skipped requests counted hourly | KPI-3, US3.3 |
| NFR-10 | Reproducibility | the evaluation can be repeated by a third party | deterministic engines; a replay tool with a fixed seed; parameter sets identified by a hash stored with every result | KPI-4, US2.4, US8.2 |

@tab:risks lists the project risks with probability, impact and mitigation.

Table: Project risks {#tab:risks}

| ID | Risk | Probability | Impact | Mitigation | Dependency |
|---|---|---|---|---|---|
| R1 | The registry changes the change-feed API or rate-limits it | L | H | the collector validates every page and stops on a malformed response; the cursor allows resumption from any point; a second feed source (npm-replicate mirror) is documented | npm registry |
| R2 | Too few real incidents in the observation period to evaluate recall | H | M | replay of documented incidents on the recorded background, three of them held out; deferred confirmation against vulnerability databases | public write-ups |
| R3 | Expert thresholds produce too many alerts for one analyst | H | M | calibration on the recorded background by replaying rule sets on stored results; every parameter set is identified and stored with the result | none |
| R4 | External API quotas are exhausted during a wave | M | M | a token bucket per source; candidates prioritised (watchlist first); skipped requests recorded and shown as gaps, not as absence of evidence | GitHub, ecosyste.ms, deps.dev, RDAP |
| R5 | The single home node fails or loses connectivity | M | H | nightly database dump; automatic restart; external uptime check with e-mail; the stack deploys unchanged to any VM | home network, power |
| R6 | The registry purges a version before stage 2 fetches it | M | L | the `time` field keeps the dates; the result records the purge as a feature; the feed interval limits the delay to about a minute | npm registry |
| R7 | Time: the BA block and the implementation compete for the same weeks | M | M | the BA document reuses the measurements and diagrams of the design; strict section order from the programme's template | – |
