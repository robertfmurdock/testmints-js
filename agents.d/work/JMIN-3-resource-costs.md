# JMIN-3 — Report acquisition and cleanup for attempt resources

[Issue #56](https://github.com/robertfmurdock/testmints-js/issues/56)

## Kind

Delivery

## Goal

Let a developer count dashboard launches and find expensive shutdowns without wrapping resource callbacks.

## Flow

Start one server through `scope.using()`. Query its startup cost using [JMIN-1](../work_completed/JMIN-1-read-run.md), then show shutdown separately. Next acquire two servers with the same label and force them to finish in reverse start order. Finally fail verification and follow both releases.

## Constraints and acceptance evidence

- Record distinct identities, owner, reportable label, monotonic durations and outcomes. Record `scope.defer()` as cleanup only. Exclude shared scopes until [JMIN-4](JMIN-4-shared-costs.md).
- Distinguish acquisition failure, release failure and interrupted recording. Missing release evidence cannot establish a leak.
- Break the sink during a failed assertion and failed cleanup. Preserve the original error, secondary failures and reverse disposal order.
- Read old artifacts and compare enabled and disabled cost. Document visible labels and invisible external resources. Never capture arguments, credentials or returned objects.
- Compare reporting disabled, enabled and failing against the same controlled callbacks. If A starts first but B registers first, release A then B exactly once. Catch a reporter that changes this order or hides its own failure.

## Plan

1. Exercise the public scope through a registered scenario and collect correlated events.
2. Show a typed query for counts and separate acquisition and release costs.

## Execution log
