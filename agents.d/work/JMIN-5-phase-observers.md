# JMIN-5 — Count application activity during Playwright phases

[Issue #57](https://github.com/robertfmurdock/testmints-js/issues/57)

## Kind

Investigation

## Goal

Give a dashboard developer a runnable fixture that shows requests and application updates beside phase durations for unchanged scenarios.

## Flow

A dashboard keeps updating after all builds finish. Compare a quiet board with one that still commits updates during verification. Can a Playwright fixture expose that difference without changing the scenario? First prove attribution with known request counts in adjacent phases. Count a request that spans exercise and verify once at its start. Explain why observation alone cannot establish cause.

## Constraints and acceptance evidence

- Repeat with a second numeric counter such as React commits. Associate named, unit-bearing samples with [JMIN-1](../work_completed/JMIN-1-read-run.md) attempts. Exclude headers, bodies and assertion data.
- Isolate two concurrent attempts and a retry. Distinguish measured zero, missing samples, skipped phases and interruption.
- Throw an assertion while an observer fails. Preserve the assertion, detach listeners and complete cleanup. Bound slow sampling and explain which time enters phase durations.
- Compare enabled and disabled runs without changing routing or caching.
- Make one sample fail on the active board. The report must distinguish this gap from a measured zero on the quiet board. An ordinary fixture and documented query can close the investigation.

## Plan

1. Try native fixtures, phase boundaries and the existing sink. Document any missing adapter access.
2. Deliver the fixture, example query and recommendation on whether a public extension is needed.

## Execution log
