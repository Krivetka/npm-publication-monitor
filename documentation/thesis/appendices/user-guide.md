# User guide {#app:user-guide}

## Start the system

Docker with Compose v2 is enough. No file has to be edited.

```
git clone https://github.com/Krivetka/npm-publication-monitor.git
cd npm-publication-monitor
docker compose -f compose.full.yml up -d --build
docker compose -f compose.full.yml ps
```

Every service must report "healthy"; `migrate` exits after its work. The dashboard is then at `http://127.0.0.1:8090/npm/` and the API reference at `http://127.0.0.1:8090/npm/api/docs`. The collector starts at the current head of the registry feed, so live publications appear within a minute. A file `.env` is optional: `GITHUB_TOKEN` raises the GitHub budget, `ANALYST_TOKEN` switches the verdicts on. `docker compose -f compose.full.yml down` stops the system; the option `-v` also removes the data.

## Pages of the dashboard

The dashboard is a single-page web application. It needs no installation and no account, and it works in any current browser, including a phone. A green dot next to *Live feed* shows that the stream is connected. @tab:guide-pages lists the pages; @fig:guide-overview shows the first one.

Table: Pages of the dashboard {#tab:guide-pages}

| Page | What it shows |
|---|---|
| Overview | the funnel from feed events to alerts (24 h), the live pulse, the health of the collector and both stages, hourly charts (48 h), feature hits, source requests, the latest alerts |
| Live feed | every journal event as it arrives; filters all / flagged / candidates / alerts, a package filter, pause |
| Alerts, Stage 2 | enriched candidates with final score, verdict and features |
| Stage 1 | events with at least one stage-1 feature, filtered by feature |
| Statistics | hourly charts, feature hits and source requests for 24 hours to 30 days |
| Search | all journal events of one package and the history of its maintainers |
| My dependencies | the alerts on the packages of a pasted lock file; the list stays in the browser |

![Overview page: funnel, feed pulse, pipeline status, hourly charts](../assets/images/overview.png){#fig:guide-overview}

## Read a score

The preliminary score is the sum of the weights of the stage-1 features. An event is a candidate at 2 or more, or at any score when the package is on the watchlist of the top 1 000. The final score adds the stage-2 weights. An alert needs a final score of 4 or more with at least 2 from stage-2 features; for a watchlist package the stage-2 evidence alone is enough. The package must still be in the registry, and one package gives one alert in six hours. Red marks alerts only, always with an icon. An event has no timestamp of its own, so the card shows the observation time and the bound after which the event appeared.

## Review an alert

1. Open **Alerts** and select the time of a row. The event card opens (@fig:guide-card).
2. The top band shows the verdict, the final score and its parts: stage-1 features, stage-2 features and the threshold.
3. **Package version history** draws every version on a time axis: a colour per publisher, hollow dots for versions that the registry removed, red dots for this event.
4. **Why this score** lists each feature with its explanation, measured value, threshold and weight.
5. **Publication** compares the version with the previous one of the same release line.
6. **Sources** says what each source answered, or that a request was skipped for quota.
7. Record the verdict: *Confirmed*, *False positive* or *Undecided*, with a note and a reference. The first time, the page asks for the analyst token.

![Event card of an alert](../assets/images/event-card.png){#fig:guide-card}

## Watch the live feed

New events appear on top. When a stage finishes an event, its row changes in place. The filters show only flagged events, candidates or alerts. When the list is scrolled away from the top or paused, new events wait, and a banner "N new events" returns to the top.

## Frequent questions

**The status says that the collector polled minutes ago. Is data lost?** No. The collector continues from its stored position. Events collected after a gap carry a wide interval, and the temporal features ignore them.

**A candidate shows "awaiting enrichment" for a long time.** Stage 2 waits until the registry shows the version, and stops after 10 minutes. An unreachable registry is tried five times.

**A source says "skipped: quota".** The hourly budget of the source is used up. The feature is not computed, so the score is a lower bound.

**The score is above 4 and there is no alert.** The stage-2 features weigh less than 2, or the package raised an alert in the last six hours; the card then says "repeat of".

**Where is the raw evidence?** At the bottom of every card (*Full snapshot (JSON)*) and at `GET /api/v1/events/{seq}`.
