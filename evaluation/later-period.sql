-- The replay period (31 full days, 15 October – 14 November 2026) against the 16 days after it.
-- Read-only; run on the server with the reporting role:
--   psql "$DATABASE_URL_READ" -X -q -f evaluation/later-period.sql
\pset pager off
\pset footer off
SET default_transaction_read_only = on;
SET statement_timeout = '120s';

\echo == events and candidates by period
WITH b(p, t0, t1) AS (VALUES ('replay', timestamptz '2026-10-15', timestamptz '2026-11-15'),
                             ('later',  timestamptz '2026-11-16', timestamptz '2026-12-02')),
e AS (SELECT p, count(*) AS events FROM b JOIN feed_event f ON f.observed_at >= t0 AND f.observed_at < t1 GROUP BY p),
c AS (SELECT p, count(*) FILTER (WHERE candidate) AS candidates FROM b JOIN stage1_result s ON s.event_time >= t0 AND s.event_time < t1 GROUP BY p)
SELECT p AS period, extract(day FROM t1 - t0)::int AS days, events,
       round(events / extract(day FROM t1 - t0)) AS events_day, candidates,
       round(candidates / extract(day FROM t1 - t0)) AS candidates_day,
       round(100.0 * candidates / events, 2) AS pct
FROM b JOIN e USING (p) JOIN c USING (p) ORDER BY t0;

\echo == stage-1 engines by period
SELECT CASE WHEN event_time < '2026-11-15' THEN 'replay' ELSE 'later' END AS period, engine, count(*) AS results,
       min(event_time)::date AS first_day, max(event_time)::date AS last_day
FROM stage1_result
WHERE (event_time >= '2026-10-15' AND event_time < '2026-11-15') OR (event_time >= '2026-11-16' AND event_time < '2026-12-02')
GROUP BY 1, 2 ORDER BY 4, 1;

\echo == candidates a day by stage-1 feature
SELECT f->>'id' AS feature,
       round(count(*) FILTER (WHERE event_time < '2026-11-15') / 31.0) AS replay_day,
       round(count(*) FILTER (WHERE event_time >= '2026-11-16') / 16.0) AS later_day
FROM stage1_result, jsonb_array_elements(features) f
WHERE candidate AND ((event_time >= '2026-10-15' AND event_time < '2026-11-15') OR (event_time >= '2026-11-16' AND event_time < '2026-12-02'))
GROUP BY 1 ORDER BY 3 DESC;

\echo == the 15 scopes with the most candidates, later period
WITH s AS (SELECT split_part(package, '/', 1) AS scope, count(*) AS candidates, count(DISTINCT package) AS packages,
                  count(DISTINCT event_time::date) AS days
           FROM stage1_result
           WHERE candidate AND package LIKE '@%' AND event_time >= '2026-11-16' AND event_time < '2026-12-02'
           GROUP BY 1 ORDER BY 2 DESC LIMIT 15),
t AS (SELECT count(*) AS n FROM stage1_result WHERE candidate AND event_time >= '2026-11-16' AND event_time < '2026-12-02')
SELECT scope, candidates, packages, days, round(100.0 * candidates / n, 1) AS pct_of_candidates,
       round(100.0 * sum(candidates) OVER (ORDER BY candidates DESC, scope) / n, 1) AS cumulative_pct
FROM s, t ORDER BY candidates DESC, scope;

\echo == external requests a day by source
SELECT source,
       round(sum(requests) FILTER (WHERE hour < '2026-11-15') / 31.0) AS replay_day,
       round(sum(requests) FILTER (WHERE hour >= '2026-11-16') / 16.0) AS later_day
FROM source_usage
WHERE (hour >= '2026-10-15' AND hour < '2026-11-15') OR (hour >= '2026-11-16' AND hour < '2026-12-02')
GROUP BY ROLLUP (source) ORDER BY 3 DESC;
