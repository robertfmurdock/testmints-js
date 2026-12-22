# JMIN-8 — Keep resources alive until concurrent exercise work settles

[Async ownership proposal](../../docs/testmints-typescript.md#safe-async-support)

## Goal

Determine when a caller needs explicit task ownership to prevent cleanup while another operation still uses a resource.

## Flow

Two writes share a scoped client. One rejects while the other waits at a controlled barrier. Observe whether the client remains open until the second write finishes and the first failure reaches the runner.

## Constraints and acceptance evidence

- Contrast early rejection through `Promise.all` with an ordinary helper that awaits all settlements. Show the success case entering verify only after both writes finish.
- On failure, skip verify, preserve rejection and release errors, and close exactly once after settlement. Use explicit signals instead of sleeps.
- If a launcher is prototyped, drop its returned promise and prove that enrolled work remains owned. Distinguish cooperative cancellation, ignored signals and worker termination. Make no guarantee for arbitrary detached promises.

## Plan

1. Reproduce premature release with a controlled client and record the observable ordering.
2. Deliver executable examples and a direction-log decision describing what ordinary functions solve and any remaining executor responsibility.

## Execution log
