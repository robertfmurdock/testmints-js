# JMIN-7 — Retain multiple non-throwing verification failures

[Verification direction](../../docs/library-direction.md)

## Goal

Show how a team using a non-throwing assertion library can see every failed check and still release resources.

## Flow

Use one explicit adapter to verify two incorrect fields asynchronously. When verification finishes, the runner reports both discrepancies. Teardown and resource release each run and their failures remain available.

## Constraints and acceptance evidence

- Demonstrate a passing case, two recorded failures, and an ordinary throw after recording a failure. Show useful runner diagnostics for all failures, including cleanup errors.
- Make finalization automatic once selected. Keep it within verify, isolate concurrent attempts and preserve ordinary throw and rejection behavior.
- Keep application Result and Either values usable as data. Avoid global collectors, assertion inspection or universal failure shapes.

## Plan

1. Choose a concrete assertion system and exercise its adapter in a real runner.
2. Deliver a runnable integration example and update the direction log with evidence for or against core support.

## Execution log
