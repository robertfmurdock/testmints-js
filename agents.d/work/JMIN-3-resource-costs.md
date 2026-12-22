# JMIN-3 — Report acquisition and cleanup for attempt resources

[Issue #56](https://github.com/robertfmurdock/testmints-js/issues/56)

## Goal

Let a developer count dashboard launches and find expensive shutdowns without wrapping resource callbacks.

## Flow

Two overlapping `scope.using()` calls share a name. Verification fails. The developer follows each acquisition to its own release in actual cleanup order using [JMIN-1](JMIN-1-read-run.md).

## Constraints and acceptance evidence

- Record distinct identities, owner, reportable label, monotonic durations and outcomes. Record `scope.defer()` as cleanup only. Exclude shared scopes until [JMIN-4](JMIN-4-shared-costs.md).
- Distinguish acquisition failure, release failure and interrupted recording. Missing release evidence cannot establish a leak.
- Break the sink during a failed assertion and failed cleanup. Preserve the original error, secondary failures and reverse disposal order.
- Read old artifacts and compare enabled and disabled cost. Document visible labels and invisible external resources. Never capture arguments, credentials or returned objects.

## Plan

1. Exercise real scoped callbacks through `CleanupScope` and collect correlated events.
2. Show a typed query for counts and separate acquisition and release costs.

## Execution log
