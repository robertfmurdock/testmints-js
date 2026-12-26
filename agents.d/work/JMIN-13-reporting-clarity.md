# JMIN-13 — Make reporting failures easier to follow

Follow-up to [JMIN-12](../work_completed/JMIN-12-review-recent-changes.md), requested by RoB
on December 25, 2026.

## Kind

Delivery

## Goal

Make it clear who records a failed write and how it affects the saved run.

## Flow

One worker loses access to its event stream. Its attempts share a diagnostic. Another run
can fail independently. The manifest preserves the runner verdict and identifies lost data.

## Constraints and acceptance evidence

- Keep the artifact format and runner APIs. Use real files and check both marker locations.
- A global reset must fail the overlapping-run example. A permanent suppression after a failed
  marker write must fail the recovery example.

## Plan

1. Separate producer failure handling from manifest assembly.
2. Organize the examples around readers' questions and remove repeated filesystem setup.

## Execution log

- December 25, 2026 — Vitest constructs a sink per attempt. Playwright reuses a sink. The
  producer path identifies the worker and run across sinks, even for copied contexts.
- First pass — One worker-local object now owns duplicate suppression and the two marker
  writes. Manifest discovery and writing are separate. Both adapters delegate finalization
  errors to the manifest writer. The unchanged suite passed all 144 tests with `npm run check`.
  `npm run build` and `git diff --check` passed.
- Second pass — Extracted the internal Vitest reporter. Direct examples supply just the parts
  of a test case the reporter reads. Real Vitest runs still prove plugin installation and file
  qualification. Recorded [RoB’s guidance](../../docs/rob-log.md#2026-12-25--where-to-exercise-variations).
  Letting a pending result through produced an extra row. A fresh reader suggested forcing
  incomplete runs to report a passing verdict. That fault passed until the blocked-result
  example used a failed test. Both faults were removed. Build, diff check and all 144 tests passed.
- Third pass — Split artifact examples from Vitest and inspector examples. Manifest tests
  arrange files directly. The marker retry test exercises ProducerFailures with two distinct
  errors. Kept the overlap scenario across sinks and manifests because it checks both lifetimes.
  A global reset logged three times, permanent suppression logged only once, and ignoring
  either marker location lost its filename. Restored all four faults. Build, diff check and
  all 146 tests passed. A reader also flagged recovery after losing a saved result and the
  diagnostic for an initial manifest write failure for follow-up.
