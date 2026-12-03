# Conclusion

The goal was a continuous, metadata-based monitoring service that gives a security engineer a signal before the advisory. The service is built and has run since 14 October 2026. The results follow the five objectives.

1. The analysis showed that the two largest attacks of 2026 on npm were visible in publication metadata, where the content scan of the registry does not look, and that none of the six analogues watches this layer continuously for the consumer.
2. The requirements fix five goals, six KPIs, 31 user stories and ten non-functional requirements, each with a way to verify it.
3. The collector stores about 100 000 events a day and lost none in the restart test. The first stage needs no network request. The second stage enriches the candidates from five sources, and no request was skipped by a budget.
4. The database, the REST API with its stream and the dashboard explain every alert by named features with values, thresholds and weights, and keep the evidence after the registry removes a version.
5. The evaluation measured recall (two of two reference incidents, one of three held-out; 39 % and 1 % of their packages), delay, precision (about 5 % of a sample of alerts) and the request reduction (97.5 %).

Hypothesis 1 is confirmed for the reference incidents and rejected for the held-out ones: both reference incidents raise an alert within 10 minutes in every replay, and of the three held-out incidents only one raises an alert, later than 10 minutes. A malicious version from the usual account of an established package leaves no trace in metadata before enrichment. Hypothesis 2 is confirmed for the replay period as a mean and not for the 16 days after it, when a few scopes released versions in series; in both periods the first stage removes more than 95 % of the enrichment cost. On the live system 30 of 1 629 packages later named in a malware advisory had raised an alert, a median of 16 hours earlier. The service is a filter for an analyst and not an automatic gate.

Further work has five directions: find the cause of the journal gaps to reach the planned coverage; teach stage 1 the usual release rhythm of a package; add a light check of install scripts and of the publisher for quiet packages; raise the precision with the verdicts of the analyst; send alerts to the user and report failures of the service itself. The project complements content scanning and does not replace it. The statement on the use of AI tools is in @app:statements.
