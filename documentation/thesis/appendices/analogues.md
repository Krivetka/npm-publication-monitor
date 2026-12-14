# Comparison of analogues {#app:analogues}

@tab:analogues-full compares the six examined solutions with the proposed system on eight criteria.

Table: Comparison of analogues on eight criteria {#tab:analogues-full}

| Criterion | npm audit[^ba-10] | GuardDog[^ba-30] | Snyk Advisor[^ba-31] | deps.dev / Scorecard | Aikido Intel + Safe Chain[^ba-32][^ba-33] | Socket.dev[^ba-34] | Proposed system |
|---|---|---|---|---|---|---|---|
| Layer analysed | advisory database | package content | advisories + curated metadata | repository practices, dependency graph | vendor's content scan; version age at install | package content + some publisher signals | publication metadata and history |
| Moment of detection | after an advisory exists | on scan of a tarball | after an advisory or curation | periodic | hours after publication; at install | at install / pull request | minutes after publication |
| Covers a compromised publisher | no | no | after curation | no | no (content and age only) | partly (new-maintainer signal; campaign banner curated afterwards) | in part (publisher vs. release history; a quiet version from the usual account is missed) |
| Watches the whole registry continuously | no | no | no | no (periodic) | vendor-side yes; consumer sees a list | no (per consumer) | yes (change feed) |
| Explainable per-finding evidence | advisory link | rule and code line | score components | scorecard checks | verdict label only | alert reasons | feature, value, threshold, weight |
| Evidence kept after the registry purges a version | no | no | note only | no | listing only | banner only; versions not analysable | yes (snapshot at observation) |
| Licence and cost | open source, free | open source, free | commercial, free tier | open data, free | feed free to read; Safe Chain open source | commercial, free tier | open source |
| API and automation | CLI, JSON | CLI, JSON | web, API on paid tiers | REST API | CLI wrapper; feed on the web | CLI, GitHub app, API | REST, WebSocket, OpenAPI |
