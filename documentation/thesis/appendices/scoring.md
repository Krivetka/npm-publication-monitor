# Features, thresholds and the scoring algorithm {#app:scoring}

The appendix gives every feature of the two stages with its condition, its weight and the reason for the choice, then the algorithm, then the dependence of the number of alerts on the thresholds. The values are those of the engines `v3` (stage 1) and `v6` (stage 2), which produced the results of the evaluation.

The weights are expert estimates on one scale. A weight of 2 or more means that the feature alone makes an event a candidate (stage 1) or is enough evidence for an alert (stage 2). A weight of 0.5 to 1 marks a fact that is common in normal work and counts only together with other features. The thresholds were then calibrated on the recorded stream so that the share of candidates stays inside the request budget of stage 2.

## Features of stage 1

Stage 1 sees the event (package name, document revision, the interval of its appearance), the previous event of the same package in its own journal and the daily list of the 10 000 most popular packages. A rate feature compares the count of the last 10 minutes with the mean of the windows of the previous 24 hours: z = (count − mean) / max(deviation, 1). It needs 6 hours of history, and it ignores an event whose appearance interval is wider than 60 seconds.

Table: Features of stage 1 {#tab:features-1}

| Feature | Fires when | Weight | Reason |
|---|---|---|---|
| `rate_package` | changes of the package in 10 minutes: z ≥ 2.5 and at least 3 | 2 | several versions at once is the trace of node-ipc; alone it makes a candidate |
| `breadth_mature` | namespaces in which a mature package (10 revisions or more) woke up after a day of silence, in 10 minutes: z ≥ 4 and at least 5 | 2 | a worm touches unrelated namespaces with one version each; a monorepo release counts as one namespace |
| `rate_scope` | events in the scope in 10 minutes: z ≥ 6 and at least 10 | 1 | a burst in a scope is usually a monorepo release, so it needs a second feature |
| `rate_cluster` | events of unscoped packages with the same first name token: z ≥ 6 and at least 10 | 1 | a family of look-alike names; the same reason |
| `rate_global` | all events of the registry in 10 minutes: z ≥ 4 | 0.5 | context only: the whole registry is busy |
| `rev_regression` | the package appears again after a deletion, or its revision number goes down | 2 | a name taken over after removal; rare in normal work |
| `rev_jump` | the revision grows by 3 or more in one event | 1 | several changes merged into one event; supports `rate_package` |
| `dormant_awake` | a mature package had no event for 30 days or more | 1 | an abandoned package is a usual target; a late release is also normal |
| `new_package` | revision 2 or less | 0.5 | most new packages are harmless; it counts with a look-alike name |
| `name_homoglyph` | the name equals a popular name after the replacement of look-alike characters | 2 | deliberate imitation; alone it makes a candidate |
| `name_scope_typo` | the scope looks like the scope of a popular package and the base name is the same | 2 | the same |
| `name_transposition`, `name_keyboard`, `name_separator`, `name_edit` | two adjacent letters swapped; one letter replaced by a neighbouring key; a difference only in separators; one character inserted, deleted or replaced (names of 4 characters or more) | 1.5 | a typing error of the user; a candidate together with `new_package` |
| `name_reorder`, `name_affix` | the same words in another order; a popular name with a service word (`js`, `node`, `cli`) | 1 | many honest packages have such names |
| `watchlist` | the package is among the 1 000 most downloaded | 0 | not a sign of an attack: the package is always enriched because of its reach |

## Features of stage 2

Stage 2 compares the versions of the event with the history of the package: the versions published more than 10 minutes before the first version of the event. Comparisons with the history need at least 3 earlier versions.

Table: Features of stage 2 {#tab:features-2}

| Feature | Fires when | Weight | Reason |
|---|---|---|---|
| `publisher_new` | the account published none of the earlier versions | 3 | the main trace of a stolen token or a new owner |
| `publisher_from_trusted` | the last five versions came only from CI (trusted publishing), this one was uploaded with a token | 2.5 | a release that goes around the pipeline: what a stolen token of a maintainer looks like |
| `install_script_added` | a `preinstall`, `install` or `postinstall` script that the previous version did not have | 2.5 | the usual way to run code on installation |
| `install_script_new_package` | a new package has an install script from its first version | 2 | the same for a new name; less weight, because native modules do this |
| `email_domain_expired` | the domain of the publisher's e-mail address has expired | 2 | the account can be taken over through password recovery |
| `non_adjacent_branches` | versions in release lines that are not adjacent (9.x and 12.x), within 10 minutes | 2 | the trace of node-ipc: an attacker covers all users at once |
| `provenance_repo_mismatch` | the attested source repository is not the declared one | 2 | the attestation is valid but belongs to another repository |
| `package_missing` | the package document is no longer available | 2 | the registry has already acted; no alert, because nothing is left to show |
| `version_removed` | the version is in the time history and was removed from the registry | 2 | a confirmation, not evidence: it does not count towards the evidence minimum |
| `trusted_config_changed` | another trusted-publishing configuration | 1.5 | a new pipeline can publish the package |
| `publisher_recent` | the account of the publisher appeared less than 30 days ago, the package is mature | 1.5 | a new account on an established package |
| `email_domain_young` | the e-mail domain was registered less than 180 days before the publication | 1.5 | a domain registered for the attack |
| `major_jump` | the major version grows by 2 or more (calendar versions excluded) | 1.5 | a version made to win over every range |
| `dormant_release` | 365 days or more since the previous version | 1.5 | an abandoned package comes to life |
| `repo_changed` | the manifest names another repository | 1.5 | the source moved |
| `repo_inactive` | no push to the repository for 180 days or more | 1.5 | a release without work in the repository |
| `publisher_returned` | the publisher released nothing for 365 days while others did | 1 | an old token used again; also a normal return |
| `maintainers_added` | new accounts among the maintainers | 1 | common in teams |
| `install_script_changed` | the command of an install script changed | 1 | common in native modules |
| `size_jump` | the unpacked size changed 3 times or more, and by at least 100 KB | 1 | an added payload; also a new build output |
| `multi_branch` | versions in adjacent release lines within 10 minutes | 1 | usual patch releases of two lines |
| `repo_removed`, `git_head_dropped`, `repo_missing`, `repo_archived` | the manifest has no repository any more; earlier versions had a commit id, this one has none; the declared repository does not exist; the repository is archived | 1 | the link to the source is weaker; each is common alone |
| `files_jump` | the number of files changed 2 times or more, and by at least 10 | 0.5 | weak alone |
| `deps_added` | new runtime dependencies | 0.5 | weak alone |
| `publisher_to_trusted` | the package moved from a token to trusted publishing | 0.5 | context: a good practice, recorded for the history |
| `git_head_unknown` | the commit of the version is not in the declared repository | 0.5 | publishing before the push is common practice |

Table: Decision thresholds {#tab:thresholds}

| Parameter | Value | Reason |
|---|---|---|
| Candidate: preliminary score | ≥ 2, or the package is on the watchlist | one strong feature or two weak ones; keeps the share of candidates near 2.5 % |
| Alert: final score | ≥ 4 | a candidate plus evidence of stage 2 |
| Alert: weight of the stage-2 features | ≥ 2 | a burst of stage 1 with one weak feature is not evidence |
| Alert on a watchlist package | stage-2 weight ≥ 2, any final score | the watchlist adds no preliminary score; added after the replay of ChainDrop |
| Repeat window | 6 hours for a package | a pipeline that publishes every minute gives one alert |
| Settle time before enrichment | 60 seconds | the registry serves the package document later than the feed |

## Algorithm

```
STAGE 1: for each event e of the change feed, no network request
  prev <- previous event of e.package in the journal
  F <- empty list of features
  if prev was a deletion or e.rev < prev.rev:    add rev_regression
  else if e.rev - prev.rev >= 3 and e is precise: add rev_jump
  if e is a deletion: store the result; stop
  if e.rev <= 2:                                  add new_package
  if package is mature and silent for 30 days:    add dormant_awake
  if package is in the top 1 000:                 add watchlist
  else if name looks like one of the top 10 000:  add name_<kind>
  if e is precise (appearance interval <= 60 s):
    for each counter: registry, package, scope or cluster, breadth
      n <- events of the counter in the last 10 minutes
      z <- (n - mean of the day) / max(deviation of the day, 1)
      if history >= 6 h and n >= minimum and z >= threshold:
        add the rate feature of the counter
  prescore  <- sum of the weights of F
  candidate <- prescore >= 2 or watchlist
  store (prescore, candidate, F, engine id)

STAGE 2: for each candidate c, watchlist first, then by prescore
  wait until 60 s after the event
  doc <- package document of the registry
         (the only necessary source: 5 retries, then "failed")
  if doc is gone: store package_missing, no alert; stop
  V <- versions of doc published in the appearance interval of c
  H <- versions published more than 10 minutes before the first of V
  F <- compare V with H: publisher, maintainers, manifest, lines
  for each other source: ecosyste.ms, deps.dev, GitHub, RDAP
    if its hourly budget allows a request: add its features to F
    else: record "skipped: quota" for the source
  evidence <- sum of the weights of F, without version_removed
  final    <- c.prescore + sum of the weights of F
  alert    <- evidence >= 2 and (final >= 4 or c.watchlist)
  if alert and the package had an alert in the last 6 hours:
    alert <- false; mark the result as a repeat
  store (final, alert, F, evidence snapshot, engine id)
        in one transaction
```

## Dependence of the alerts on the thresholds

A stricter threshold can only remove alerts, so the stored alerts answer the question without a new run. @tab:sensitivity applies stricter values of the two alert thresholds to the 914 alerts of 28 October – 19 November 2026 (21.6 days) and to the random sample of 120 of them that has verdicts: 6 confirmed, 110 false, 4 undecided.

Table: Alerts and confirmed alerts for stricter thresholds {#tab:sensitivity}

| Final score | Stage-2 weight | Alerts a day | Alerts of the sample | Confirmed of the 6 | Share confirmed |
|---|---|---|---|---|---|
| ≥ 4 (current) | ≥ 2 (current) | 42.3 | 120 | 6 | 5.0 % |
| ≥ 5 | ≥ 2 | 24.2 | 59 | 3 | 5.1 % |
| ≥ 6 | ≥ 2 | 5.7 | 15 | 0 | 0 % |
| ≥ 7 | ≥ 2 | 2.7 | 6 | 0 | 0 % |
| ≥ 4 | ≥ 3 | 11.8 | 30 | 0 | 0 % |
| ≥ 4 | ≥ 4 | 4.2 | 12 | 0 | 0 % |

The number of alerts falls fast: a threshold of 6 leaves one alert of seven. The share of confirmed alerts does not rise. The six confirmed alerts have final scores from 4 to 5.5 and a stage-2 weight of 2 to 2.5, the lowest values that still give an alert, so a stricter threshold removes them first. The replay agrees: the alert of node-ipc has a score of 8.5 and stays, but the median score of the ChainDrop events is 5.5, so a threshold of 6 loses at least half of the events of that wave.

The sum does not rank true alerts above false ones; the kind of the feature does. In the sample `install_script_added` is in 6 alerts and 4 of them are confirmed (one event in one scope), `install_script_new_package` is in 8 with 1 confirmed, and the features of release lines, size and repository state (`non_adjacent_branches` 29, `repo_missing` 25, `multi_branch` 20, `size_jump` 18) are in no confirmed alert. The weights should therefore follow the measured precision of each feature and not one common threshold. Six confirmed alerts, four of them one event, are too few to fit the weights without fitting them to this sample, so the engine was not changed; the verdicts collected on the running system are the data for that step.
