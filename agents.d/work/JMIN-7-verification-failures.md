# JMIN-7 — Retain multiple non-throwing verification failures

[Verification direction](../../docs/library-direction.md)

## Kind

Investigation

## Goal

Show how a team using a non-throwing assertion library can see every failed check and still release resources.

## Flow

A member saves a profile. Verify the returned name and locale with Playwright’s `expect.soft`. First show a correct save, then return two wrong fields and inspect both native diffs. Compare the runner verdict with the recorded verify outcome before introducing an adapter.

## Constraints and acceptance evidence

- Demonstrate a passing case, two recorded failures, and an ordinary throw after recording a failure. Show useful runner diagnostics for all failures, including cleanup errors.
- If a local adapter is needed, finalize automatically within verify, including asynchronous checks. Isolate concurrent attempts and preserve ordinary throw and rejection behavior.
- Keep application Result and Either values usable as data. Avoid global collectors, assertion inspection or universal failure shapes.
- Verify both distinct diagnostics survive teardown and release errors. Keeping only the last check must fail the example. An ordinary native recipe can close the investigation.

## Plan

1. Demonstrate adoption in a real Playwright scenario. Add a local adapter only for a demonstrated gap in native behavior.
2. Deliver a runnable integration example and update the direction log with evidence for or against core support.

## Execution log
