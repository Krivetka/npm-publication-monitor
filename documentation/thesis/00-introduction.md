# Introduction

**Relevance and problem.** In the second quarter of 2026 the npm registry accounted for 96.6 % of all malicious open-source packages recorded by Sonatype.[^ba-1] Since 28 July 2026 the registry scans the content of every new package before it becomes installable.[^ba-2] A week later the ChainDrop worm published 444 packages and 2 212 versions in under four hours from compromised but legitimate accounts, with valid provenance attestations.[^ba-3][^ba-4] A content scanner cannot tell a stolen credential from its owner. Such publications differ in their metadata: who published, when, in what rhythm, into which release lines. No examined service watches this layer continuously for the consumer. Security engineers learn about a compromised package from the news, when the evidence is gone. Maintainers get no signal that someone else published their package. Researchers cannot measure the residual risk after the registry's gate, because the registry deletes the malicious versions.

**Object and subject.** The object is the process of detecting suspicious publications in the public npm registry, from the publication of a version until a security engineer has evidence to act on. The subject is the automatable side of that process: scoring the stream of publication events from metadata and package history, selecting a few candidates for enrichment (requests to external sources for more data), and producing explainable alerts with durable evidence.

**Goal and objectives.** The goal is to design, implement and evaluate a continuous, metadata-based monitoring service that gives security engineers an actionable signal before the advisory. Objectives:

1. analyse the current detection of suspicious publications, the sources and six analogues;
2. specify verifiable requirements with measurable KPIs;
3. implement a durable collector of the change feed, a first filtering stage without network requests and an enrichment stage with quota control;
4. implement storage, a REST API and a dashboard with explainable alerts;
5. evaluate detection quality and the efficiency of the first stage.

**Research questions and hypotheses.** Question 1: does filtering by metadata alone find compromised publications before the advisory? Question 2: how much enrichment cost does the first stage remove? Hypothesis 1: when the versions of a documented incident are inserted into the recorded stream of events (a replay), an alert appears in every replay of the two reference incidents (node-ipc, ChainDrop), which were used for tuning, and in at least two of the three held-out incidents, which were not, within 10 minutes of the first publication of a wave (the publications of one incident). Hypothesis 2: on average, at most 3 % of events reach enrichment, which needs at most 15 000 external requests a day.

**Methods.** The requirements come from document analysis, measurement of the live change feed and external-API quotas, benchmarking of six analogues and two consultations with the supervisor. The solution uses two-stage filtering and a weighted sum of explainable features instead of a trained model. The replay measures recall, precision, detection delay and request reduction.

**Scientific and practical significance.** The project measures the residual risk after the registry's content gate, and the limits of the metadata-only approach, on a recorded month of the stream. Security engineers can use the alerts and the evidence snapshots, which survive the registry's purge; researchers can repeat the evaluation with the replay tool.
