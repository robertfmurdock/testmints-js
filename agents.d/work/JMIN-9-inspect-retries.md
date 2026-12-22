# JMIN-9 — Keep earlier failures visible when a retry passes

[Issue #55](https://github.com/robertfmurdock/testmints-js/issues/55) · Supports [JMIN-1](JMIN-1-read-run.md)

## Kind

Delivery

## Goal

Let a developer inspecting a saved run see why the first attempt failed even when the next attempt passed.

## Flow

Inspect a Playwright run where a timeout prevented a phase attachment and a retry succeeded. Find the timeout and the successful retry separately. Then add another test with the same display title.

## Constraints and acceptance evidence

- Reproduce the lost runner-only failure through `testmints inspect` before changing the reader. Verify the diagnostic, attempt identity and exit behavior.
- Cover a runner hook failing after successful verification. Preserve test-level results when older artifacts or Vitest cannot attribute them to an attempt. Never guess from title or file order.
- Keep valid records before a truncated tail, diagnose unsupported versions and distinguish a missing end from a pass. Preserve nonzero exits for failed and incomplete runs.
- Keep attempt history distinct from the runner's final verdict. Show a clean completed run that exits successfully.

## Plan

1. Capture real adapter output and exercise the CLI before and after the fix. Use controlled copies for truncation and version cases.
2. Preserve available correlation in the reporters and inspector. Leave the public Node API to JMIN-1.

## Execution log
