# JMIN-5 — Count application activity during Playwright phases

[Issue #57](https://github.com/robertfmurdock/testmints-js/issues/57)

## Goal

Give a dashboard developer a runnable fixture that shows requests and application updates beside phase durations for unchanged scenarios.

## Flow

Install a passive request counter once. Send known requests in adjacent phases, including one that starts in exercise and ends in verify. Attribute by request start and explain why observing activity during verify does not establish its cause.

## Constraints and acceptance evidence

- Repeat with a second numeric counter such as React commits. Associate named, unit-bearing samples with [JMIN-1](JMIN-1-read-run.md) attempts. Exclude headers, bodies and assertion data.
- Isolate two concurrent attempts and a retry. Distinguish measured zero, missing samples, skipped phases and interruption.
- Throw an assertion while an observer fails. Preserve the assertion, detach listeners and complete cleanup. Bound slow sampling and explain which time enters phase durations.
- Compare enabled and disabled runs without changing routing or caching.

## Plan

1. Try native fixtures, phase boundaries and the existing sink. Document any missing adapter access.
2. Deliver the fixture, example query and recommendation on whether a public extension is needed.

## Execution log
