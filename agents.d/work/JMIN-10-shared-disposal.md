# JMIN-10 — Trace rollback and disposal through a template hierarchy

[Template lifetime](../../docs/template-design.md) · Builds on [JMIN-4](../work_completed/JMIN-4-shared-costs.md)

## Kind

Delivery

## Goal

Let a maintainer locate the cost and failure of closing a shared admin client separately from closing its parent service.

## Flow

Two scenarios reuse an admin client. After both finish, the owner disposes the root. Read one client release followed by one service release, each attributed to its own scope.

## Constraints and acceptance evidence

- Report release duration and outcome once per resource. Keep disposal outside individual attempt teardown totals. An unused child contributes no acquisition or release.
- Separately fail child initialization after acquisition. Observe one immediate rollback, cached failure on reuse and no duplicate release at disposal.
- Preserve native teardown failures and continued parent cleanup when child disposal fails. Missing release evidence after interruption remains unknown.

## Plan

1. Extend the managed template examples with a saved-run query and compare reporting on and off.
2. Demonstrate that charging each dependent attempt for the same release fails the query. Document the ownership rules.

## Execution log
