# Upstream baseline

Not recorded yet: `upstream.json` lands in part 2 of FAC-493, once two timed runs
of the pinned revision agree. Until then `baseline.ts --compare` has nothing to
compare with.

## Known flaky

- **`@gadgets/google-gatekeeper`, first test command.** Killed for 60 seconds of
  silence when it shares the machine with other suites. On its own, its longest
  silence at the start was 32 seconds.
- **`@gadgets/bundled-blueprints`, "answers FACT past 170 at once, and MAX/MIN
  over ranges too big to spread".** Took 5,036 ms against its 5-second limit in
  one CI run and passed in others.
