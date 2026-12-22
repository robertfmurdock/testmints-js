# JMIN-1 — Read saved Vitest and Playwright runs from TypeScript

[Issue #55](https://github.com/robertfmurdock/testmints-js/issues/55)

## Goal

Let a developer rank passing scenarios by verification time using a public Node entry point without starting a runner.

## Flow

A suite contains two tests with the same title. One times out before attaching phases and passes on retry. The developer inspects the directory and queries it in TypeScript. Both views preserve the failure and distinguish the two tests.

## Constraints and acceptance evidence

- Run the typed example against real artifacts from both adapters. Preserve producer, test and attempt identity, ordered phases, durations, skips and native outcomes. Keep ranking in caller code.
- Keep runner-only results visible. A failed runner hook after successful verification must remain a failure. Keep test-level outcomes separate when retry attribution is unknown.
- Read existing artifacts. Diagnose unsupported versions, malformed tails and interrupted attempts while retaining valid records. Never display an unfinished attempt as passed or invent a zero duration.
- Use the same reader in `testmints inspect`. Preserve error detail and nonzero exits for failed or incomplete runs. Keep ordinary definitions and the executor unchanged.

## Plan

1. Reproduce lost results when the inspector indexes retries by test ID. Establish what each adapter can record and add correlation only where supported.
2. Extract decoding from `src/cli.ts`, publish the Node export and exercise it from a packaged TypeScript consumer.

## Execution log
