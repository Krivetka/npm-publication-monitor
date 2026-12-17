# Retrospective

## What is implemented in full

The collector, both stages, the scoring with stored evidence, the REST API with its stream, and the dashboard with verdicts work as the requirements describe, and the system has run since 14 October 2026. The minimum requirements of Back-end, Front-end, Adaptive UI, Database and API documentation are met, with the deviations of @app:checklists. Three decisions paid off. The external world was measured before the design: the rate of the feed, the size of package documents and the quotas of the sources fixed the two-stage architecture. The scoring logic does no input or output, so an incident could be replayed as a test before the system saw a real alert. The evidence was stored at the moment of observation: the registry later removed the malicious versions, and the snapshots kept them.

## What is implemented in part, and why

**The goals.** @tab:results gives the figures. KPI-2 and KPI-3 (the share of candidates and the number of requests) are met in the replay period as a mean and missed in the 16 days after it: with the same stage-1 engine, a few scopes that release in series doubled the hits of the feature for a burst of one package. Stage 1 does not learn the usual rhythm of a package. KPI-4 and KPI-6 (detection and its delay) are met for the two reference incidents only: of three held-out incidents one raises an alert, late and on about 1 % of its packages. KPI-5 is not met over the registry: the alerts a day are above the target of 30, and of 10 after calibration. KPI-1 is not met: the journal covers 95.4 % of the first 32 days against a target of 99 %, with one outage of ten hours and many short gaps of unrecorded cause.

**The alerts.** By the sample of 120, about 32 of 34 alerts a day are false. One analyst gave the verdicts, and four of the six confirmed alerts belong to one event, so the share of true alerts is known only roughly. An analyst cannot review all alerts, so the page *My dependencies* shows only the alerts on the packages of one project: under one a day for real lock files.

**The deployment.** The project description named a cloud server, centralised logs and failure alerts. The system runs in containers on a private server, with a public read-only copy; log shipping is prepared and not switched on, and nothing outside the server reports a failure. The Cloud criterion was replaced by Containerization for this reason.

## What is not done, and the compromises

A malicious version published from the usual account as the next version of an established package leaves no trace for stage 1, so it never reaches enrichment: the incident nx was missed for this reason. A light check of install scripts and of the publisher for quiet packages would close the gap at about 11 500 more requests a day, 46 % above KPI-3 in total; it is not built. When the manifest does not change either, as in chalk/debug, metadata cannot show the attack at all.

The compromises were deliberate. Rules on version numbers moved from stage 1 to stage 2, because a feed event carries no version. The watchlist rule of the alert was added after the held-out replay; it does not change the held-out result. A reconstruction of an incident from a summary flattered the system, so every scenario is now built from advisories and the registry's own dates.

## Summary

The pipeline and its interfaces are complete, and the limits are measured, not assumed. The open work is the coverage of the journal, the precision of the alerts and the quiet single-version attack.
