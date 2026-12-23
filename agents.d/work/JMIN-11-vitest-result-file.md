# JMIN-11 — Record the test file on Vitest runner results

Found in [JMIN-2](../work_completed/JMIN-2-compare-runs.md)

## Kind

Delivery

## Goal

Let someone reading a saved run identify a skipped or plain Vitest test by its file, as they can
for a test that ran with `mint`.

## Flow

A suite skips a test and inserts another above it. Compare a run from before with one from after.
The skipped test appears once, with its full title and its skipped outcome.

## Constraints and acceptance evidence

- Attempt titles include the file and runner results leave it out. Give both the same full title,
  including `describe` names. Check nested suites and two files that share a test title.
- Keep reading older recordings, whose results have no file. Decide whether the comparison example
  still needs its lookup and its `cannot match file` outcome for them, and record why.
- Check how the longer title reads in `testmints inspect`. Playwright titles already include the
  file, so leave them alone.
- Consider recording the Vitest project name at the same time. Without it, runs of different
  projects can match. Leave it out if it needs a format change.

## Plan

1. Show the missing file with a skipped test in a real recording, then record it in the reporter.
2. Rerun the comparison examples. Remove the `Known limit:` comment if the limit is gone.

## Execution log
