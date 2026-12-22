# JMIN-2 — Compare phase costs across two saved runs

[Issue #58](https://github.com/robertfmurdock/testmints-js/issues/58)

## Kind

Investigation

## Goal

Let a maintainer tell whether setup became cheaper for the same workload.

## Flow

A maintainer removes a wait from setup. In a second scenario the same wait moves into exercise. Use [JMIN-1](../work_completed/JMIN-1-read-run.md) in a local script to show workload differences first, then rank comparable attempts by setup change with before, after, signed delta and adjacent phase costs.

## Constraints and acceptance evidence

- Document the matching key and retry policy. Surface added, removed, ambiguous, retried, skipped, incomplete and outcome-changing cases. Duplicate titles alone cannot establish a match.
- Use one scenario that removes setup work and one that moves it to exercise. Only the first saves total work.
- Demonstrate two overlapping tests that each get slower while elapsed time falls. Report summed work separately and leave elapsed time unknown without reliable boundaries.
- Include a [dashboard comparison](https://github.com/robertfmurdock/ze-great-dashboard/blob/main/docs/testmints-case-study.md) example with medians, ranges and a zero baseline. Leave budgets to callers.

## Plan

1. Build deterministic paired artifacts with known changes.
2. Run an ordinary TypeScript script against saved runs. Publish the recipe and record whether any matching or reporting problem warrants a library change. The script alone can satisfy the use case.

## Execution log
