# Sample change: format a duration

A small, harmless change that shows a coding client can work in this repo. It is
not product code. Do the change in your own worktree and throw it away after.

`formatDuration(seconds)` turns a whole number of seconds into short text.

- **R1.** Under a minute, show seconds: `45` gives `45s`.
- **R2.** From a minute up, show minutes and two-digit seconds: `125` gives `2m 05s`.
- **R3.** From an hour up, show hours, two-digit minutes and two-digit seconds:
  `3725` gives `1h 02m 05s`.
- **R4.** Anything but a whole number, zero or more, throws a `RangeError`.

## The change

R1, R2 and R4 work. R3 is missing on purpose: `3725` gives `62m 05s` today.

1. Add a test for R3 in `format-duration.test.ts` and see it fail.
2. Implement R3 in `format-duration.ts`.
3. Run the checks in the [development guide](../../docs/development.md#checks).

Change only those two files. Leave the edit uncommitted for review.
