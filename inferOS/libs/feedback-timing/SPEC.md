# Feedback timing

[The offline example](../../docs/feedback-evidence.md) uses these pure rules for each client,
scenario and cache state separately. All times are finite, nonnegative milliseconds.

- **T1** takes the mean of the two central observations for an even sample count.
- **T2** uses the nearest rank for p95 and needs at least 20 answers.
- **T3** counts a pass or a reported violation as an answer. Report outages separately.
- **T4** withholds a budget verdict if a wait went unanswered, a person has yet to agree
  the limits or there are too few samples. Both the median and p95 must fit their limits.
- **T5** reports a slowdown only above both the absolute and proportional thresholds.
  Name missing stages separately.
- **T6** keeps timings advisory. These calculations never permit a merge or consume a retry.
