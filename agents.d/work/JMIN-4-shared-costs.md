# JMIN-4 — Distinguish shared preparation from waiting in setup

[Template lifetime](../../docs/template-design.md) · Builds on [JMIN-3](JMIN-3-resource-costs.md)

## Goal

Show whether sharing a login saved work when several scenarios waited for it.

## Flow

Hold one initializer open until two attempts are waiting. Release it, start a third attempt with the cached value, then dispose the template. Query one preparation, two waits, one reuse and one shared release.

## Constraints and acceptance evidence

- Keep each elapsed setup duration intact. Link waits to the shared instance and count acquisition once even when setup intervals overlap.
- Distinguish independent instances in one worker and fresh preparation after worker replacement. A retry can reuse an existing instance.
- Show a failed child initializer rolling back once, cached failure for later callers and child-before-parent disposal. Preserve native disposal errors and lazy unused templates.
- Verify attribution with controlled synchronization, without timing thresholds or serialized shared values.

## Plan

1. Model preparation and disposal outside any single attempt and link dependent attempts.
2. Publish the concurrent example and a query separating work from waits in the template guide.

## Execution log
