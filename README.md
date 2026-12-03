# npm Publication Monitor — integration with external APIs

This branch holds the application and, of the project documents, the one of this criterion.
The whole project is on the branch [main](https://github.com/Krivetka/npm-publication-monitor/tree/main).

The npm Publication Monitor has no data of its own. Every fact it uses comes from a public
service: the change feed and the metadata of the npm registry, ecosyste.ms, deps.dev, the
GitHub REST API and RDAP. This page shows how the system talks to them.

| | |
|---|---|
| Where the criterion is implemented | `src/collector/feed.ts`, `src/stage2/sources.ts`, `src/stage2/external.ts`, `src/stage2/enrich.ts`, `src/stage2/main.ts`, `src/popular/source.ts`, `src/lib/backoff.ts` |
| Tests | `test/feed.test.ts`, `test/stage2-external.test.ts`, `test/stage2-registry.test.ts` |
| Measured use | table `source_usage`; `GET /api/v1/stats/sources`; the *Statistics* page of the dashboard |
| How to run | section [Running](#running) below |

## The sources

| Source | Endpoint | Used by | What it gives | Authentication | Budget |
|---|---|---|---|---|---|
| npm registry, change feed | `replicate.npmjs.com/registry/_changes` | collector | every change of a package: name, revision, position | none; `User-Agent` | one poll every 5 s |
| npm registry, package document | `registry.npmjs.org/<package>` | stage 2 | versions, publisher, maintainers, scripts, dates | none; `User-Agent` | 3 000 per hour |
| ecosyste.ms, package | `packages.ecosyste.ms/…/packages/<name>` | stage 2 | state of the repository: archived, last activity | none | 2 000 per hour (shared with the next row) |
| ecosyste.ms, maintainer | `packages.ecosyste.ms/…/maintainers/<login>` | stage 2 | when the publisher was first seen | none | |
| ecosyste.ms, popular names | `packages.ecosyste.ms/…/package_names` | `popular`, once a day | the 10 000 most downloaded names for the look-alike check | none | ten requests a day |
| deps.dev | `api.deps.dev/v3/…/versions/<version>` | stage 2 | the source repository in the build attestation | none | 1 000 per hour |
| GitHub REST API | `api.github.com/repos/<owner>/<repo>/commits/<sha>` | stage 2 | whether the commit of the version exists in the repository | bearer token (optional), API version header | 4 000 per hour with the token, 50 without |
| RDAP | `rdap.org/domain/<domain>` | stage 2 | registration and expiry date of the publisher's e-mail domain | none | 200 per hour |

Three schemes of access are in use: an anonymous request with an identifying `User-Agent`
(`npm-publish-monitor/0.1 (research)`), a bearer token with a pinned API version (GitHub), and
a redirecting bootstrap service (rdap.org sends the request to the registry of the top-level
domain). The GitHub token is optional: without it the client lowers its own budget from 4 000
to 50 requests an hour and the system keeps working.

## One enrichment

```mermaid
sequenceDiagram
  participant Q as queue (database)
  participant S2 as stage 2
  participant B as budgets
  participant R as npm registry
  participant X as ecosyste.ms, deps.dev,<br/>GitHub, RDAP
  Q->>S2: next candidate (watchlist first, then by prescore)
  S2->>B: take a request for "registry"
  B-->>S2: yes
  S2->>R: GET package document
  R-->>S2: 200 / 404 / error
  alt the document did not come
    S2->>Q: retry later, delay doubles (5 attempts)
  else the new version is not in the document yet
    S2->>Q: defer for 2 minutes
  else
    par up to five requests at once
      S2->>B: take for each source
      B-->>S2: yes, or no (the request is not sent)
      S2->>X: GET …
      X-->>S2: answer, or error
    end
    S2->>Q: score, evidence, and for every source: status, "quota" or "error"
  end
```

## Rate limits and the queue

- **A budget per source.** `Budget` in `sources.ts` is a token bucket: `perHour` requests an
  hour, refilled evenly. A request takes a token before it is sent. When the bucket is empty
  the request is **not sent**: the outcome is `quota`, the skip is counted, and the event
  keeps a note that this source was not asked.
- **The limit the server announces.** When GitHub answers 403 or 429 with
  `x-ratelimit-remaining: 0`, the client reads `x-ratelimit-reset` and pauses the GitHub
  bucket until that moment (an hour when the header is missing).
- **Priority.** The queue is the table of stage-1 results that have no stage-2 result. It is
  read in this order: packages of the watchlist first, then by preliminary score, then by
  age (`loadQueue` in `stage2/store.ts`). When budgets are short, the most important
  candidates get them.
- **Settle time.** A candidate waits 60 seconds before enrichment: the CDN of the registry
  serves a new version with a delay.
- **Accounting.** Every request, error and skip is counted per source and hour in
  `source_usage`. These counters are a result of the research, not only a monitoring aid: they
  are the cost that stage 1 saves.

## Caching

| What | Where | For how long |
|---|---|---|
| RDAP answer about a domain | table `rdap_cache` (`domainCache` in `stage2/store.ts`) | 30 days; a hit costs no request and the card says `cached` |
| The list of popular names | table `popular_package`, one snapshot a day; stage 1 holds it in memory and reads it again every 10 minutes | a day |
| Repository state | not fetched from GitHub at all: ecosyste.ms mirrors these fields, so the scarce GitHub budget is kept for the commit check | — |

## Retries

| Failure | Reaction |
|---|---|
| The feed does not answer or answers with an error | the collector repeats the poll after a delay with exponential back-off and full jitter: a random value under `min(5 min, 1 s · 2^attempt)` (`lib/backoff.ts`). The cursor did not move, so nothing is lost |
| The package document did not come | the candidate is retried up to five times, with a delay under `min(30 min, 30 s · 2^attempt)`; then it is stored with the kind `error`, so the queue does not stall |
| The new version is not in the document yet | deferred for two minutes (the CDN delay), not counted as a failure |
| A secondary source fails or times out | no retry: the event is scored without this source |
| Writing the result fails | repeated with back-off until it succeeds |

Every request has a timeout (`AbortSignal.timeout`): 30 s for the feed, 60 s for stage 2,
120 s for the list of popular names.

## Degradation

Only the npm registry is necessary. Each other source gives one group of features, and the
system works without it:

| Source that is away | What is lost | What the reader sees |
|---|---|---|
| ecosyste.ms | `repo_archived`, `repo_inactive`, `publisher_recent` | the card lists the source with `error` or `quota` |
| deps.dev | `provenance_repo_mismatch` | the same |
| GitHub | `git_head_unknown`, `repo_missing` | the same |
| RDAP | `email_domain_young`, `email_domain_expired` | the same |
| ecosyste.ms, list of popular names | nothing at once: stage 1 uses the last snapshot | the status tile shows the date of the snapshot |
| npm registry | enrichment stops; collection resumes from the cursor | the health endpoint answers 503 after 5 minutes |

A score with a skipped source is a lower bound. The card says which sources answered, so an
analyst knows what the score is based on.

## Measured use

Thirty days to 2 December 2026, from `source_usage` (the same numbers are on the public
*Statistics* page):

| Source | Requests | Errors | Share of errors | Skipped by budget |
|---|---|---|---|---|
| npm registry (package documents) | 246 239 | 1 717 | 0.70 % | 0 |
| ecosyste.ms | 116 146 | 577 | 0.50 % | 0 |
| deps.dev | 84 323 | 6 | 0.01 % | 0 |
| GitHub | 38 793 | 12 | 0.03 % | 0 |
| RDAP | 1 408 | 40 | 2.84 % | 0 |

That is about 16 000 requests a day for about 100 000 registry events a day. Without stage 1
every event would need enrichment; the evaluation puts the saving at 97.5 %
(`evaluation/report.md` on the main branch). No request was skipped by a budget in this
period: the budgets are above the real need, and they are a guard for a burst, not a brake.

## Parsing and validation

An answer of an external service is not trusted. `parseChangesResponse` checks the feed page:
positions are numbers, they increase, and the page does not go behind the cursor; a page that
fails is an error and is fetched again. The analysers of `external.ts` are pure functions from
an answer to features; a missing or oddly shaped field gives no feature and no exception. They
are tested with answers in the format of the real services.

## Tests

| File | What |
|---|---|
| `test/feed.test.ts` | a feed page in the real format; an empty page; a position as a string; a cursor that goes back; a malformed answer; growth and cap of the back-off |
| `test/stage2-external.test.ts` | one test per source and feature (archived repository, recent publisher, attested repository that differs, missing commit, fresh and expired domain); the token bucket refills over time; an enrichment where GitHub is skipped by the budget still gives a score; a version that is not in the document yet is deferred; a document that does not come is retried |
| `test/stage2-registry.test.ts` | the analysis of the package document |

The tests pass a fake source client to `enrichCandidate`; no test calls a real service.

## Requirements of the criterion

The criterion is the one of the approved project description.

| Requirement | Status | Where |
|---|---|---|
| Independent sources: npm registry, GitHub REST API, RDAP, deps.dev, ecosyste.ms | done | table *The sources* |
| Different authentication schemes | done | anonymous with `User-Agent`; bearer token with an API version; a redirecting bootstrap service |
| Different rate limits | done | a token bucket per source; the server's own limit is honoured for GitHub |
| Queue with quota control and priorities | done | `loadQueue`, `Budget` |
| Response caching | done for RDAP and the list of popular names | section *Caching* |
| Retries with exponential delay | done | `lib/backoff.ts`; feed, package document, storage |
| Correct degradation when a source is away | done | section *Degradation* |

## Known limits

- The answers of ecosyste.ms, deps.dev and GitHub are not cached: each is asked once per
  event, and an event is enriched once.
- Only GitHub's rate-limit headers are read. A 429 of another source is counted as an error.
- The secondary sources are not retried. A source that is away for an hour leaves an hour of
  events without its features; they are not asked again later.
- ecosyste.ms is one service for three uses. When it is away, two feature groups and the
  daily list are affected together.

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
