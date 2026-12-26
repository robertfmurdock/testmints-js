# JMIN-4 — Distinguish shared preparation from waiting in setup

[Template lifetime](../../docs/template-design.md) · Builds on [JMIN-3](../work_completed/JMIN-3-resource-costs.md)

## Kind

Delivery

## Goal

Show whether sharing a login saved work when several scenarios waited for it.

## Flow

Hold one initializer open until two attempts are waiting. Release it, start a third attempt with the cached value, then query one preparation, two waits and one reuse. Counting a login for every dependent must fail this example.

## Constraints and acceptance evidence

- Keep each elapsed setup duration intact. Link waits to the shared instance and count acquisition once even when setup intervals overlap.
- Distinguish independent instances in one worker and fresh preparation after worker replacement. A retry can reuse an existing instance.
- An unused template stays lazy. Leave hierarchy, rollback and disposal reporting to [JMIN-10](JMIN-10-shared-disposal.md).
- Verify attribution with controlled synchronization, without timing thresholds or serialized shared values.

## Plan

1. Model preparation outside any single attempt and link dependent attempts.
2. Publish the concurrent example and a query separating work from waits in the template guide.

## Execution log
