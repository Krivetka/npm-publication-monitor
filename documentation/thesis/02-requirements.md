# System requirements

## Vision, goals and KPIs

This part states the requirements as they were set; part 4 says which were not implemented.

For security engineers and maintainers who depend on the npm registry, the npm Publication Monitor is a continuous early-warning service that flags suspicious package publications minutes after they happen, before the code is analysed and before the registry removes the evidence. Unlike content scanners and vulnerability databases, which see malware only once it is recognised, the monitor works on publication metadata and package history, where a compromised publisher is visible and a valid attestation proves nothing.

The business goals are: (G1) reduce the window between a malicious publication and the first actionable signal from hours to minutes; (G2) make the signal cheap enough to run over the whole registry on one node within the quotas of public APIs; (G3) make every alert explainable and verifiable by an analyst; (G4) keep evidence of every flagged publication after the registry purges it; (G5) measure the residual risk after the registry's content gate with a reproducible method. @tab:kpi gives the KPIs of these goals.

Table: Key performance indicators {#tab:kpi}

| KPI | Goal | Baseline | Target |
|---|---|---|---|
| KPI-1 Continuous operation | G1, G2 | no continuous observer of the feed exists | feed coverage ≥ 99 % of the observation period (sum of gaps longer than 5 minutes ≤ 1 %; every gap documented) |
| KPI-2 Stage-1 pass-through | G2 | 100 % of events would need enrichment without a pre-filter | ≤ 3 % of events reach stage 2 |
| KPI-3 External requests per day | G2 | ≈ 422 000 requests a day to enrich every event (99 000 events a day × 4.3 requests per enriched event, measured in the replay period) | ≤ 15 000 requests a day; no source quota exhausted |
| KPI-4 Recall on replayed incidents | G1, G5 | no analogue gives the consumer a signal with the evidence of the publication; a vendor's content scanner detected node-ipc in about three minutes for its own customers,[^ba-20] and the write-ups of both reference incidents appeared the same day[^ba-3] | an alert in every insertion of the two reference incidents (node-ipc, ChainDrop) and in at least two of the three held-out incidents (chalk/debug, Shai-Hulud, nx), replayed with parameters frozen beforehand |
| KPI-5 Alerts per day | G3 | ≈ 250 alerts a day over the registry with the initial expert weights (first 64 h of background, before calibration) | (a) over the registry, for the operator: ≤ 30, ≤ 10 after calibration; (b) for one consumer's dependency list of about 2 000 packages: ≤ 3, so that a 15-minute review fits |
| KPI-6 Detection delay | G1 | hours (vendor advisory) to days (`npm audit` after the advisory database update) | ≤ 10 minutes from the first publication of a wave to the alert, on the reference and the held-out incidents |

## Stakeholders

The project has six stakeholder roles (@tab:stakeholders in @app:requirements-tables). The supervisor, the reviewing expert with the committee, and the researcher/operator (the author) have high influence. The security analyst, the security engineer of the introduction in the role of a user, is the primary user, who reviews alerts and records verdicts. The package maintainer is the secondary user and wants a signal that their package was published unexpectedly. The external data providers (npm, ecosyste.ms, deps.dev, GitHub, RDAP) are passive; the quota layer protects them.

Two composite personas, an application security engineer and a library maintainer, describe the two user roles in @app:requirements-tables; no interviews were held.

## Project scope

In scope: continuous collection of the registry change feed with a persisted cursor; stage 1 – temporal, nominal and revision lanes and a watchlist – without network requests; stage 2 – enrichment from five sources under quotas; weighted-sum scoring, evidence snapshots, maintainer-set history, analyst verdicts and a filter by a consumer's dependency list; a REST API with an OpenAPI 3.1 contract[^ba-35] and a WebSocket stream; a single-page dashboard usable on a phone; containerised deployment with health checks, central logs and an external uptime check; a privacy notice, retention periods and an exclusion list; replay-based evaluation on the recorded background.

Out of scope: analysis of package content (the registry's gate already covers this layer); machine learning (no labelled corpus, and explainability is a requirement); comparison of the tarball with the source repository; dependency confusion; blocking or quarantining packages. The main constraints are one developer, one always-on home node and no hosting budget (@tab:constraints in @app:requirements-tables).

## Solution concept

The system is a pipeline of single-purpose processes around one PostgreSQL database (@fig:context). The *collector* reads the registry change feed and stores every event. *Stage 1* scores every event from the journal alone, without network requests: bursts of publications, "wake-ups" of mature packages across unrelated scopes (the `@name/` prefixes of organisations), names that look like popular names, and a watchlist of the most popular packages. *Stage 2* enriches only the candidates of stage 1, under per-source quotas, and compares the publication with the package's own history: publisher, maintainers, age of the e-mail domain, lifecycle scripts, size and dependencies. An alert needs evidence of stage 2; a burst alone is not enough. A version or package that the registry has already removed is a confirmation, not evidence. The *web* process serves the API and the dashboard. Part 3 gives the processes and the thresholds.

![Context diagram: users, the system and external systems](assets/context.svg){#fig:context}

Two alternatives were rejected (@tab:alternatives in @app:requirements-tables). Content scanning of every new tarball duplicates the registry's gate, is blind to a compromised publisher and costs 18–27 GB of traffic a day. Polling a fixed list of the top-N packages misses new packages, typosquats and worm propagation. The chosen metadata stream covers the whole registry for one feed connection and enriches 2–3 % of events.

## Functional requirements

@tab:epics lists the nine epics with their MoSCoW priority. They hold 31 user stories; @app:backlog gives every story with its acceptance criteria.

Table: Epics and priorities {#tab:epics}

| Epic | Name | Priority |
|---|---|---|
| E1 | Durable collection | Must |
| E2 | Cheap filtering (stage 1) | Must |
| E3 | Enrichment and evidence (stage 2) | Must |
| E4 | Explainable alerts and verdicts | Must |
| E5 | Dashboard and API | Must |
| E6 | Adaptive user interface | Should |
| E7 | Operations | Should |
| E8 | Evaluation by replay | Must |
| E9 | Calibration | Could |

The key story is US2.1 (Must): as an analyst I want a burst of publications of a quiet package flagged within a minute, so that I see a hijacked package before the advisory. Its acceptance criterion: *given* a package with no publication in the last 24 hours, *when* three or more changes of it (by revision increment) arrive within 10 minutes with reliable timestamps, *then* the third event is a candidate with the feature `rate_package` and its value, within 60 seconds.

@app:diagrams shows the layouts of the live feed, the overview and the event card. @tab:backlog-traceability in @app:backlog traces the goals to their KPIs, epics and stories.

## Use case scenario

**UC1 – Review an alert.** The actor is the security analyst. An event has reached the alert threshold; the analyst has the analyst token.

1. The analyst opens the Alerts list and sees the new alert with its score and feature chips.
2. The analyst opens the event card. It shows the score composition, the version timeline with the publisher of every version, the feature table with values and thresholds, and the evidence snapshot.
3. The analyst checks the package on the registry and the repository.
4. The analyst records the verdict *confirmed* with a note; the system stores and shows it.

Alternative flows: the analyst records *false positive*; one source shows "skipped: quota", and the analyst decides from the remaining evidence; without the token the system refuses the verdict. In the second use case, a package maintainer searches for a package and sees that a new account published the last version (`publisher_new`). @app:diagrams holds the use case diagram and the system sequence diagram of UC1.

## Non-functional requirements

@tab:nfr in @app:requirements-tables states the ten non-functional requirements. The most important are:

- NFR-1 Durability: no event is lost or duplicated across restarts; the cursor and the events are written in one transaction.
- NFR-2 Performance: stage 1 sustains ≥ 1 000 events/s on the target node (> 700× the measured 1.4 events/s).
- NFR-3 Latency: ≤ 10 minutes from the first event of a wave to the alert on the dashboard (60 s of waiting for the registry included).
- NFR-4 Availability: processes restart after a reboot; the health endpoint returns 503 when the collector is silent for 5 minutes.
- NFR-8 Accessibility: the feed and the card are functional at 390 px; contrast is ≥ 4.5:1 for text.

The other requirements cover capacity, security, usability, fair use of the sources and reproducibility.

## Legal and ethical requirements

The system processes only data that the registry publishes openly: package names, version numbers, timestamps, publisher user names and the e-mail addresses attached to versions and maintainers. User names and e-mail addresses are personal data under the GDPR.[^ba-28] An alert attaches an automatic label to a named account, and before calibration most of about 250 alerts a day were false.

The legal basis is legitimate interest, Article 6(1)(f). The publisher of a version is the main signal of a compromised account, and no less intrusive data carries it. The data is public and published in a professional role, but a false label can harm a reputation. These measures limit that risk:

- Access: the dashboard and the API are open only to the analysts of the deployment; no public page shows alerts with account names, and a public demonstration shows them pseudonymised.
- Wording: an alert is a signal for review with its evidence, never a statement that an account is malicious.
- Minimisation: an e-mail address is used only to derive the domain for the RDAP look-up and is never shown or sent to a third party.
- Retention: snapshots of candidates without an alert are deleted after 30 days; alerts, their snapshots and verdicts are deleted six months after the defence; the journal holds package names only.
- Transparency: Article 14(5)(b) applies, because informing each data subject would take disproportionate effort; a public privacy notice states the purpose, the legal basis, the retention and a contact.
- Right to object, Article 21: on request an account goes on an exclusion list; its name is removed from stored snapshots and is no longer stored, unless a confirmed incident gives compelling grounds (Article 21(1)).

The deployment is not commercial. External data sources are used within their published terms and rate limits.[^ba-5][^ba-24][^ba-25][^ba-26][^ba-27] The dashboard follows WCAG 2.1 level AA,[^ba-29] and development follows the applicable practices of NIST SP 800-218.[^ba-9]

## Risks

@tab:risks in @app:requirements-tables lists the seven project risks. The most important are:

- R2 (probability high, impact medium): too few real incidents in the observation period to evaluate recall. Mitigation: replay of documented incidents on the recorded background, three of them held out.
- R3 (high, medium): expert thresholds produce too many alerts for one analyst. Mitigation: calibration on the recorded background.
- R5 (medium, high): the single home node fails or loses connectivity. Mitigation: nightly database dump, automatic restart, external uptime check with e-mail.

## Summary

The requirements fix five business goals with six KPIs, nine epics with 31 user stories, ten non-functional requirements, the legal basis and seven risks. The technical part implements the solution concept: the processes of the pipeline realise the epics, and the non-functional requirements constrain the architecture and the deployment. The result is verified against the KPIs of @tab:kpi; recall and detection delay (KPI-4, KPI-6) are measured by replay of the reference and the held-out incidents.
