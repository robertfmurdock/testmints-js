import { execFile } from "node:child_process";
import { readFile } from "node:fs/promises";
import { resolve } from "node:path";
import { promisify } from "node:util";
import type {
	JSONReport,
	JSONReportSpec,
	JSONReportSuite,
} from "@playwright/test/reporter";
import { assert, expect, test } from "vitest";
import type { TestmintEvent } from "../src/index.js";
import { readRun } from "../src/node.js";
import { readManifest } from "../src/reporting.js";
import { mint } from "../src/vitest.js";
import { captureInspector } from "./capture-inspector.js";
import { captureOutcome, failureOf } from "./capture-outcome.js";
import {
	onlyRun,
	playwrightRetry,
	recordingIn,
	runnerResults,
} from "./saved-runs.js";
import { temporaryDirectory } from "./temporary-directory.js";

const run = promisify(execFile);

function runPlaywright(directory: string, config: string, ...args: string[]) {
	return run(
		process.execPath,
		[
			"node_modules/@playwright/test/cli.js",
			"test",
			"-c",
			config,
			"--output",
			resolve(directory, "results"),
			...args,
		],
		{ env: { ...process.env, TESTMINTS_PLAYWRIGHT_OUTPUT: directory } },
	);
}

test(
	"Playwright records the same phases as native steps and keeps retries on their own workers",
	mint({
		setup: ({ scope }) => temporaryDirectory(scope, "Playwright recordings"),
		exercise: (directory) =>
			runPlaywright(directory, "test/playwright.config.ts"),
		verify: async (_, directory) => {
			const { manifest, events } = await recordingIn(directory);
			const report: JSONReport = JSON.parse(
				await readFile(resolve(directory, "native.json"), "utf8"),
			);
			expect(manifest.status).toBe("complete");
			const download = nativeScenario(report, "a downloaded member report");
			const steps = download.tests[0]?.results[0]?.steps?.map(
				(step) => step.title,
			);
			expect(steps).toEqual(["setup", "exercise", "verify", "teardown"]);
			const phases = events
				.filter((event) => event.testId === download.id)
				.filter((event) => event.kind === "phase.start");
			expect(phases.map((event) => event.phase)).toEqual(steps);

			const retried = nativeScenario(
				report,
				"a retry receives a fresh Testmints attempt",
			);
			const following = nativeScenario(
				report,
				"a Playwright page and custom fixture",
			);
			const attempts = events.filter(
				(event) =>
					event.testId === retried.id && event.kind === "attempt.start",
			);
			expect(attempts).toHaveLength(2);
			const first = attempts.find((event) => event.attemptId.endsWith("-0"));
			const retry = attempts.find((event) => event.attemptId.endsWith("-1"));
			assert.isDefined(first);
			assert.isDefined(retry);
			expect(retry.producerId).toBeTruthy();
			expect(first.producerId).not.toBe(retry.producerId);
			expect(
				events.find((event) => event.testId === following.id)?.producerId,
			).toBe(retry.producerId);
			const run = await readRun(await onlyRun(directory));
			const markup = nativeScenario(
				report,
				"a page fixture renders shared template markup",
			);
			const markupUse = run.attempts.find((a) => a.testId === markup.id)
				?.sharedUses[0];
			const retryUse = run.attempts.find((a) => a.attemptId === retry.attemptId)
				?.sharedUses[0];
			assert(markupUse && retryUse);
			expect(markupUse.mode).toBe("wait");
			expect(retryUse.mode).toBe("wait");
			expect(markupUse.preparationId).not.toBe(retryUse.preparationId);
			for (const { preparationId, producerId } of [markupUse, retryUse]) {
				expect(run.preparations).toContainEqual(
					expect.objectContaining({
						preparationId,
						producerId,
						status: "passed",
					}),
				);
			}
			expect(
				run.attempts.find((a) => a.attemptId === first.attemptId)?.sharedUses,
			).toMatchObject([
				{ mode: "reuse", preparationId: markupUse.preparationId },
			]);
			expect(
				run.attempts.find((a) => a.testId === following.id)?.sharedUses,
			).toMatchObject([
				{ mode: "reuse", preparationId: retryUse.preparationId },
			]);
			expectContinuousSequences(events);
		},
	}),
	15_000,
);

function nativeScenario(report: JSONReport, title: string) {
	function specs(suite: JSONReportSuite): JSONReportSpec[] {
		return [...suite.specs, ...(suite.suites ?? []).flatMap(specs)];
	}
	const scenario = report.suites
		.flatMap(specs)
		.find((spec) => spec.title.startsWith(title));
	assert.isDefined(scenario, `Missing Playwright scenario: ${title}`);
	return scenario;
}

function expectContinuousSequences(events: TestmintEvent[]) {
	const producers = new Set(events.map((event) => event.producerId));
	expect(producers.size).toBeGreaterThan(0);
	for (const producer of producers) {
		const sequences = events
			.filter((event) => event.producerId === producer)
			.map((event) => event.seq);
		expect(sequences, producer).toEqual(sequences.map((_, index) => index));
	}
}

test(
	"the Playwright reporter preserves a failed verification and successful teardown",
	mint({
		setup: ({ scope }) =>
			temporaryDirectory(scope, "failed Playwright recording"),
		exercise: (directory) =>
			captureOutcome(() =>
				runPlaywright(
					directory,
					"test/playwright.failed.config.ts",
					"--grep",
					"records failed verification",
				),
			),
		verify: async (outcome, directory) => {
			expect(failureOf(outcome)).toMatchObject({ code: 1 });
			const { manifest, events, results } = await recordingIn(directory);
			expect(manifest.status).toBe("complete");
			expect(results).toMatchObject([{ status: "failed" }]);
			expect(
				events.filter((event) => event.kind === "phase.end"),
			).toMatchObject([
				{ phase: "setup", status: "passed" },
				{ phase: "exercise", status: "passed" },
				{ phase: "verify", status: "failed" },
				{ phase: "teardown", status: "passed" },
			]);
		},
	}),
	15_000,
);

test(
	"a Playwright worker shares one profile directory across tests and closes it at shutdown",
	mint({
		setup: ({ scope }) => temporaryDirectory(scope, "worker recordings"),
		exercise: (directory) =>
			runPlaywright(
				directory,
				"test/playwright.worker.config.ts",
				"--reporter=list",
			),
		verify: ({ stdout }) => {
			const events = Array.from(
				stdout.matchAll(/profile directory: (open|read|close)/g),
				([, event]) => event,
			);
			expect(events).toEqual(["open", "read", "read", "close"]);
		},
	}),
);

test(
	"a Playwright worker fixture surfaces shared disposal failure at shutdown",
	mint({
		setup: ({ scope }) => temporaryDirectory(scope, "worker recordings"),
		exercise: (directory) =>
			captureOutcome(() =>
				runPlaywright(
					directory,
					"test/playwright.failed.config.ts",
					"--grep",
					"reports a shared resource failure",
					"--reporter=line",
				),
			),
		verify: (outcome) =>
			expect(failureOf(outcome)).toMatchObject({
				code: 1,
				stdout: expect.stringContaining(
					"worker could not close the profile service",
				),
			}),
	}),
);

async function runHangingExercise(
	directory: string,
	scenario: "timeout" | "interruption",
) {
	const lifecycle = resolve(directory, "lifecycle.txt");
	const code = await new Promise<number | string | null>((done) => {
		const child = execFile(
			process.execPath,
			[
				"node_modules/@playwright/test/cli.js",
				"test",
				"-c",
				"test/playwright.stopped.config.ts",
				"--output",
				resolve(directory, "results"),
				"--grep",
				`runner ${scenario}`,
			],
			{
				env: {
					...process.env,
					TESTMINTS_LIFECYCLE_FILE: lifecycle,
					TESTMINTS_STOPPED_OUTPUT: resolve(directory, "runs"),
				},
				timeout: 45_000,
			},
			(error) => done(error?.code ?? 0),
		);
		let output = "";
		child.stdout?.on("data", (chunk: string) => {
			output += chunk;
			if (
				scenario === "interruption" &&
				output.includes("TESTMINTS_HANGING_EXERCISE")
			) {
				output = "";
				child.kill("SIGINT");
			}
		});
	});
	const runDirectory = await onlyRun(resolve(directory, "runs"));
	return { code, runDirectory, lifecycle };
}

for (const { scenario, exitCode, failure } of [
	{
		scenario: "timeout",
		exitCode: 1,
		failure: {
			status: "failed",
			error: {
				message: expect.stringContaining("Test timeout of 500ms exceeded"),
			},
		},
	},
	{ scenario: "interruption", exitCode: 130, failure: { status: "failed" } },
] as const) {
	test(
		`a Playwright ${scenario} stops the worker before cleanup and records a failure`,
		mint({
			setup: ({ scope }) => temporaryDirectory(scope, "stopped run artifacts"),
			exercise: (directory) => runHangingExercise(directory, scenario),
			verify: async ({ code, runDirectory, lifecycle }) => {
				expect(code).toBe(exitCode);
				expect(await readFile(lifecycle, "utf8")).toBe("acquired\nexercise\n");
				const manifest = await readManifest(runDirectory);
				expect(manifest.status).toBe("incomplete");
				expect(await runnerResults(runDirectory)).toMatchObject([failure]);
			},
		}),
		60_000,
	);
	test(
		`inspect reports a Playwright ${scenario} even without a phase recording`,
		mint({
			setup: async ({ scope }) => {
				const directory = await temporaryDirectory(
					scope,
					"stopped run artifacts",
				);
				return runHangingExercise(directory, scenario);
			},
			exercise: ({ runDirectory }) => captureInspector(runDirectory),
			verify: (result) => {
				expect(result.exitCode).toBe(1);
				expect(result.lines).toContain(`runner ${scenario} — FAILED`);
				expect(result.warnings).toContain("artifacts are incomplete");
			},
		}),
		60_000,
	);
}

test(
	"inspect shows the hook error and exits successfully after recovery",
	mint({
		setup: ({ scope }) => playwrightRetry(scope, "invoice cleanup"),
		exercise: captureInspector,
		verify: ({ attempts, lines, exitCode }) => {
			expect(attempts).toHaveLength(2);
			const failure = attempts.find((section) => section.includes("— FAILED"));
			expect(failure).toContain("verify passed");
			expect(failure).toContain("invoice cleanup failed");
			const retry = attempts.find((section) => section.includes("— passed"));
			expect(retry).toContain("runner passed");
			expect(retry).not.toContain("invoice cleanup failed");
			expect(lines).toContain("Runner verdict: passed");
			expect(exitCode).toBe(0);
		},
	}),
	15_000,
);
