---
paths:
  - "inferOS/**/*.test.ts"
---

# Tests in `inferOS/`

- Write expected values by hand. Do not work them out with the code under test.
- When a test fails, fix the code. Do not loosen, skip or delete the test to get a pass.
- When a property test fails, also save its seed and smallest steps as a regression. See
  [testing the tests](../../inferOS/docs/test-the-tests.md#when-a-property-fails).
- Acceptance tests are protected: a person approves each change. See
  [acceptance tests](../../inferOS/docs/acceptance-tests.md#who-approves-changes).
