# JMIN-2 — Compare phase costs across two saved runs

[Issue #58](https://github.com/robertfmurdock/testmints-js/issues/58)

## Goal

Let a maintainer tell whether setup became cheaper for the same workload.

## Flow

Read two directories with [JMIN-1](JMIN-1-read-run.md). Show workload differences first, then rank comparable attempts by setup change with before, after, signed delta and adjacent phase costs.

## Constraints and acceptance evidence

- Document the matching key and retry policy. Surface added, removed, ambiguous, retried, skipped, incomplete and outcome-changing cases. Duplicate titles alone cannot establish a match.
- Use one scenario that removes setup work and one that moves it to exercise. Only the first saves total work.
- Demonstrate two overlapping tests that each get slower while elapsed time falls. Report summed work separately and leave elapsed time unknown without reliable boundaries.
- Include a [dashboard comparison](https://github.com/robertfmurdock/ze-great-dashboard/blob/main/docs/testmints-case-study.md) example with medians, ranges and a zero baseline. Leave budgets to callers.

## Plan

1. Build deterministic paired artifacts with known changes.
2. Ship a typed offline comparison and runnable example. Validate it against saved runs before considering CLI output.

## Execution log
