# Measurements outside the replay report

`report.md` holds the replay results. This file keeps the other figures that the thesis quotes,
each with its method and its output, so that every number has a source in the repository.

## 1. Cost of a package document for every event (October 2026)

Measured on 14 October 2026, before development, on the live registry.

- Feed rate: 102 changes in 74 seconds, about 1.4 events a second, about 119 000 a day. The
  journal later showed 90 000–120 000 events a day.
- Size of the package document, for the 300 most recent events, one request per package:

| Variant | Median | p90 | p99 | Mean | Mean over the network, gzip (n = 80) |
|---|---|---|---|---|---|
| abbreviated (`Accept: application/vnd.npm.install-v1+json`) | 71 KB | 1.1 MB | 8.4 MB | 531 KB | 156 KB |
| full (`application/json`) | 148 KB | 2.7 MB | 22.9 MB | 1.26 MB | 226 KB |

At 119 000 events a day this is about 18.6 GB a day for the abbreviated document and about
27 GB a day for the full one: the "18–27 GB a day" of the thesis. Large monorepo packages pull
the mean far above the median.

## 2. Coverage of the observation period (KPI-1)

`coverage.mjs` reads an export of the journal and counts every interval between two consecutive
events that is longer than five minutes as collector downtime. The feed itself is never silent
that long.

```
$ node evaluation/coverage.mjs evaluation/data/replay/background.jsonl.gz 5
events 3168370, period 2026-10-14T11:29:18.937Z … 2026-11-15T11:06:01.692Z (32.0 days)
gaps longer than 5 min: 162, in total 35.43 h; coverage 95.38 %
  2026-11-05T02:59:56.276Z  600 min
  2026-10-22T02:37:21.857Z  42 min
  2026-10-31T20:17:08.423Z  29 min
  2026-10-28T09:02:29.208Z  29 min
  2026-10-31T01:15:33.347Z  27 min
  2026-10-29T15:56:45.663Z  27 min
  2026-10-31T23:45:26.661Z  24 min
  2026-10-29T13:00:47.497Z  23 min
  2026-10-31T19:32:46.241Z  21 min
  2026-10-31T21:55:47.948Z  21 min
  2026-10-30T06:51:37.340Z  20 min
  2026-10-28T07:32:18.874Z  20 min
```

The export is of 15 November 2026; the run above was repeated on 2 December 2026. The target of
KPI-1 is 99 %, so it is not met. The gap of 600 minutes is a restart of the host. The events of
a gap are read afterwards from the saved position, so the journal is complete; they carry a
wide time interval and the temporal features ignore them.

## 3. The 16 days after the replay period (KPI-2, KPI-3, KPI-5)

`later-period.sql` compares the replay period (31 full days, 15 October – 14 November 2026) with
the 16 days after it (16 November – 1 December). It was run on the production database, with the
read-only reporting role, on 2 December 2026.

| Measure | Replay period | Later period |
|---|---|---|
| Events a day | 99 165 | 106 141 |
| Candidates a day | 2 447 | 4 883 |
| Share of candidates | 2.47 % | 4.60 % |
| External requests a day | 10 431 | 19 177 |
| Alerts a day | 34 | 60 |

Requests a day by source:

| Source | Replay period | Later period |
|---|---|---|
| registry | 5 250 | 9 727 |
| ecosyste.ms | 2 658 | 4 453 |
| deps.dev | 1 783 | 3 353 |
| GitHub | 693 | 1 592 |
| RDAP | 47 | 51 |

Candidates a day by the stage-1 feature that fired (a candidate can have several):

| Feature | Replay period | Later period |
|---|---|---|
| `rate_package` | 2 269 | 4 195 |
| `rate_scope` | 695 | 1 530 |
| `rev_jump` | 313 | 895 |
| `dormant_awake` | 22 | 516 |
| `rate_global` | 30 | 133 |
| `rate_cluster` | 50 | 86 |
| `watchlist` | 61 | 65 |
| `new_package` | 24 | 59 |
| `breadth_mature` | 48 | 37 |
| `rev_regression` | 20 | 17 |
| the six name features together | 17 | 28 |

The 15 scopes with the most candidates in the later period:

| Scope | Candidates | Packages | Days | Share of all candidates | Cumulative |
|---|---|---|---|---|---|
| `@graphql-mesh` | 7 216 | 86 | 15 | 9.2 % | 9.2 % |
| `@mastra` | 6 110 | 155 | 12 | 7.8 % | 17.1 % |
| `@jsprismarine` | 4 696 | 54 | 13 | 6.0 % | 23.1 % |
| `@khanacademy` | 2 663 | 34 | 10 | 3.4 % | 26.5 % |
| `@uipath` | 2 151 | 90 | 7 | 2.8 % | 29.2 % |
| `@designa8` | 1 949 | 56 | 11 | 2.5 % | 31.7 % |
| `@accounter` | 1 913 | 10 | 15 | 2.4 % | 34.2 % |
| `@graphql-tools` | 1 198 | 37 | 16 | 1.5 % | 35.7 % |
| `@aglit-ai` | 959 | 1 | 16 | 1.2 % | 36.9 % |
| `@ahmedrowaihi` | 956 | 11 | 13 | 1.2 % | 38.2 % |
| `@getopencrawl` | 904 | 6 | 10 | 1.2 % | 39.3 % |
| `@omnigraph` | 897 | 13 | 13 | 1.1 % | 40.5 % |
| `@ohos-ports` | 839 | 812 | 13 | 1.1 % | 41.5 % |
| `@fusion.dev` | 673 | 24 | 7 | 0.9 % | 42.4 % |
| `@tempoxyz` | 582 | 3 | 16 | 0.7 % | 43.1 % |

Notes on the method:

- **The engine.** Stage 1 ran as `v3:a566433d` from 19 October to 1 December; the first days
  of the replay period (15–19 October) ran as `v2:f9f76cbf`. The 25 days from 21 October to
  14 November, all on `v3`, give 2 420 candidates and 10 333 requests a day, so the change
  of the engine does not explain the difference between the periods.
- **Alerts.** The reporting role cannot read the stage-2 results. The later period is the sum
  of the hourly statistics of the API (`GET /api/v1/stats/hourly`): 960 alerts in 384 hours,
  60.0 a day. The replay period is the mean of the daily table in `report.md`, where the
  current alert rule is applied to every day.
- **Requests for enrichment of every event.** 422 000 a day is the number of events of the
  replay period multiplied by the mean number of requests that one enriched candidate needed.

## 4. Alerts on the dependencies of one project (page *My dependencies*)

Measured on the production server on 19 November 2026 with `POST /api/v1/alerts/query`, which
counts the alerts on a given list of package names. The lists are the lock files of four open
projects; the period is the 21 days before the measurement.

| Lock file | Packages | Alerts a day |
|---|---|---|
| graphql-tools | 1 523 | 0.57 |
| undici | 595 | 0.14 |
| typescript-sdk | 478 | 0.10 |
| glob | 290 | 0.10 |

This is the "under one a day for real lock files" of the thesis. The answers of the server were
not kept; only the four figures above were recorded.

## 5. The alert rule of stage 2 and the held-out incidents

The rule "a watchlist package is alerted on its stage-2 evidence alone" came with stage 2 `v6`, after
the replay of the recorded ChainDrop wave. The two versions of `report.md` in the history of the
repository (stage 2 `v5:ed7f77fa` and `v6:49ba8745`, both of 19 November 2026) show what it
changed:

| Scenario | Stage 2 `v5` | Stage 2 `v6` |
|---|---|---|
| ChainDrop, recorded wave: first alert (median) | 51.3 min | 6.6 min |
| ChainDrop, recorded wave: packages alerted | 164.4 of 432 | 167.4 of 432 |
| nx, held out | no alert | no alert |
| chalk and debug, held out | no alert | no alert |
| Shai-Hulud, held out: first alert | 132.4 min | 132.4 min |
| Shai-Hulud, second wave, held out: first alert | 10.4 min | 10.4 min |

The rule was tuned on a reference incident and changed no held-out result. The delay of 6.6 minutes
for ChainDrop is therefore a result after tuning on that wave, not an independent test.

In every scenario the delay is the same in the ten runs (`report.json`, `firstAlertMs`): the
moment of insertion changes the background alerts of the window, not the detection.

## 6. Figures of the technical part of the thesis and their documents

| Figure in the thesis | Document |
|---|---|
| 487 000 requests in thirty days, by source; failed requests between 0.01 % and 2.8 %; no request skipped by a budget | `documentation/external-apis/README.md`, table of the thirty days to 2 December 2026 (246 239 + 116 146 + 84 323 + 38 793 + 1 408 = 486 909) |
| restart test: 200 000 events, 86 forced stops, none lost or repeated | `documentation/backend/README.md`; the test is `evaluation/restart-test.mjs` |
| stage 1 replays a month of events in 45 seconds | `documentation/backend/README.md` |
| unit tests cover 76 % of the back-end, 84 % with the database tests | `documentation/backend/README.md`, coverage table (76.1 % and 84.4 %) |
| 212 tests, 43 on a real database | `README.md`, section *Running* |
| first load of the dashboard 84 KB | `documentation/frontend/README.md`, bundle table (84.1 KB) |
| 62 colour tokens, about twenty components | `documentation/adaptive-ui/README.md`, design system |
| ten pages at nine sizes, 90 pairs; contrast at least 4.5:1, lowest 4.6:1 | `documentation/adaptive-ui/README.md`, audit and contrast tables; `scripts/ui-audit.mjs`, `scripts/ui-contrast.mjs` |
| 17 tables, 5 foreign keys, 30 CHECK constraints, 6 triggers, three roles | `documentation/database/README.md` and `documentation/database/schema.sql` |
| migrations on a copy of production: 91 seconds for 3.17 million events | `documentation/database/README.md`, rehearsal (1 min 31 s) |
| 16 operations, 18 schemas | `documentation/api/schemas/openapi.json` |
| image of 285 MB; the stack starts in 11 seconds and stops in one; the database grows by 1.2 GB a month | `documentation/deployment/README.md` |
