# API changelog

The version is `info.version` of the OpenAPI document. Rules: [reference/versioning.md](reference/versioning.md).

## 1.3.0 — 2026-12-03

Added

- `GET /findings` takes `limit` (1 to 500, default 500). The list was not limited before.
- The answer `401` carries the header `WWW-Authenticate: Bearer`.

Fixed

- A control character in a text filter, in a package name of the dependency query or in the
  note of a verdict is answered with `400`; it was `500`.
- A broken percent-escape in the package name of a path is answered with `400`; it was `500`.
- `seq` above the largest safe integer is answered with `400`.

## 1.2.0 — 2026-12-02

Added

- Public demonstration mode (`PUBLIC_DEMO=1` on the server). Such an instance replaces npm
  account names by pseudonyms of the form `user-` and ten hexadecimal digits in every answer
  and in every message of the stream, and answers `403` to `PUT` and
  `DELETE /events/{seq}/finding`. An instance without the mode behaves as before.
- The answers `403` and `413` of `PUT /events/{seq}/finding` and `403` of
  `DELETE /events/{seq}/finding` are in the document.

Fixed

- `ws` 8.23.1 (advisory GHSA-37g9-w4hg-h9qr in the WebSocket library).

## 1.1.0 — 2026-11-24

Added

- `POST /alerts/query`: the alerts on a list of package names with the count per day
  (operation `queryDependencyAlerts`, schema `DependencyAlerts`).
- An example for every JSON response and every request body, captured from a running instance.
- The 400 answers of `GET /events/{seq}`, `GET /findings`, `GET /packages/{name}/events`,
  `GET /packages/{name}/maintainers`, `DELETE /events/{seq}/finding` and the four statistics
  endpoints are now in the document. The server gave them before; only the document changed.
- A description for every operation; `info.contact`; an explicit empty default `security`.

Changed

- The document is valid OpenAPI 3.1: `nullable: true` (an OpenAPI 3.0 keyword) became a union
  with `"null"`. The answers of the server did not change.
- A watchlist package raises an alert on stage-2 evidence alone (stage-2 parameters v6,
  19 November). The fields of `Stage2Summary` did not change; `alert` is true more often for
  packages of the top 1 000.

## 1.0.0 — 2026-10-17

First version: status and health, the journal with filters and a cursor, the event card,
events and maintainer history of a package, verdicts with the analyst token, statistics, the
feature catalogue, the WebSocket stream, Swagger UI.
