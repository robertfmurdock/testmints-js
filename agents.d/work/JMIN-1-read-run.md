# JMIN-1 — Read saved Vitest and Playwright runs from TypeScript

[Issue #55](https://github.com/robertfmurdock/testmints-js/issues/55)

## Kind

Delivery

## Goal

Let a developer rank passing scenarios by verification time using a public Node entry point without starting a runner.

## Flow

Read a saved directory from a standalone TypeScript script. Rank two passing scenarios by verification duration. Add a skipped verification and a failed retry, then confirm neither enters the ranking as a fast pass.

## Constraints and acceptance evidence

- Run the typed example against real artifacts from both adapters. Preserve producer, test and attempt identity, ordered phases, durations, skips and native outcomes. Keep ranking in caller code.
- Keep runner-only results visible. A failed runner hook after successful verification must remain a failure. Keep test-level outcomes separate when retry attribution is unknown.
- Read existing artifacts. Diagnose unsupported versions, malformed tails and interrupted attempts while retaining valid records. Never display an unfinished attempt as passed or invent a zero duration.
- Use the same reader in `testmints inspect`. Preserve error detail and nonzero exits for failed or incomplete runs. Keep ordinary definitions and the executor unchanged.
- Compile the packaged example without casts or explicit generics. Add a rejection fixture for an invalid phase name. Prove the ranking catches sorting by total duration by reversing the two orderings.

## Plan

1. Reuse the interpretation established in [JMIN-9](../work_completed/JMIN-9-inspect-retries.md). Compare the query with the inspector on the same artifacts.
2. Extract decoding from `src/cli.ts`, publish the Node export and exercise it from a packaged TypeScript consumer.
3. Move retry attribution examples to the typed reader so tests can use structured attempts directly. Keep focused CLI checks for diagnostics and exit codes, and simplify fixture identity setup.

## Execution log
