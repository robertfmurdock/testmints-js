import { execFile } from "node:child_process";
import { mkdir, readdir, readFile, rm, writeFile } from "node:fs/promises";
import { resolve } from "node:path";
import { promisify } from "node:util";
import { threadId } from "node:worker_threads";

import { expect, test, vi } from "vitest";
import type { ResourceScope } from "../src/index.js";
import {
	completeManifest,
	NdjsonEventSink,
	readManifest,
	startManifest,
} from "../src/reporting.js";
import { mint } from "../src/vitest.js";
import { captureInspector } from "./capture-inspector.js";

const run = promisify(execFile);
const artifactRoot = resolve(".testmints-fixture");

async function captureRun(args: string[]) {
	try {
		await run(process.execPath, args);
		return { passed: true };
	} catch (error) {
		return { passed: false, error };
	}
}

test(
	"Vitest afterAll surfaces shared disposal failure at suite shutdown",
	mint({
		setup: ({ scope }) => {
			scope.defer("fixture artifacts", () =>
				rm(artifactRoot, { recursive: true, force: true }),
			);
			return "suite could not close the profile service";
		},
		exercise: () =>
			captureRun([
				"node_modules/vitest/vitest.mjs",
				"run",
				"test/fixtures/template-disposal.case.ts",
				"--config",
				"test/fixtures/reporting.config.ts",
			]),
		verify: (outcome, message) => {
			expect(outcome.passed).toBe(false);
			expect("error" in outcome && String(outcome.error)).toContain(message);
		},
	}),
);

test(
	"the Vitest plugin writes one complete phase and runner event stream",
	mint({
		setup: async ({ scope }) => {
			scope.defer("fixture artifacts", () =>
				rm(artifactRoot, { recursive: true, force: true }),
			);
			await rm(artifactRoot, { recursive: true, force: true });
		},
		exercise: async () => {
			return run(process.execPath, [
				"node_modules/vitest/vitest.mjs",
				"run",
				"test/fixtures/reporting.case.ts",
				"--config",
				"test/fixtures/reporting.config.ts",
			]);
		},
		verify: async () => {
			const runs = await readdir(artifactRoot);
			expect(runs).toHaveLength(1);
			const runDirectory = resolve(artifactRoot, runs[0] ?? "");
			const manifest = JSON.parse(
				await readFile(resolve(runDirectory, "manifest.json"), "utf8"),
			) as { status: string; producerFiles: string[] };
			expect(manifest.status).toBe("complete");
			expect(manifest.producerFiles).toHaveLength(1);
			const events = (
				await readFile(
					resolve(runDirectory, "events", manifest.producerFiles[0] ?? ""),
					"utf8",
				)
			)
				.trim()
				.split("\n")
				.map((line) => JSON.parse(line) as { kind: string; phase?: string });
			expect(events.map((event) => event.kind)).toEqual([
				"attempt.start",
				"phase.start",
				"phase.end",
				"phase.start",
				"phase.end",
				"phase.start",
				"phase.end",
				"phase.start",
				"phase.end",
				"attempt.end",
			]);
			expect(events.filter((event) => event.phase === "teardown")).toHaveLength(
				2,
			);
			const runnerEvents = (
				await readFile(resolve(runDirectory, "events", "runner.ndjson"), "utf8")
			)
				.trim()
				.split("\n")
				.map((line) => JSON.parse(line) as { kind: string; status: string });
			expect(
				runnerEvents.map((event) => `${event.kind}:${event.status}`),
			).toEqual(["runner.result:passed"]);
		},
	}),
);

test(
	"a producer write failure makes the run manifest incomplete",
	mint({
		setup: async ({ scope }) => {
			const outputDir = resolve(".testmints-health-fixture");
			const reportingError = vi
				.spyOn(console, "error")
				.mockImplementation(() => undefined);
			scope.defer("restore console error", () => reportingError.mockRestore());
			scope.defer("health fixture artifacts", () =>
				rm(outputDir, { recursive: true, force: true }),
			);
			const context = { outputDir, runId: "run-health" };
			await startManifest(context);
			const events = resolve(context.outputDir, context.runId, "events");
			await mkdir(events, { recursive: true });
			const blockedFile = resolve(
				events,
				`producer-${process.pid}-${threadId}.ndjson`,
			);
			await mkdir(blockedFile);
			return { context, sink: new NdjsonEventSink(context), reportingError };
		},
		exercise: async ({ context, sink, reportingError }) => {
			const emission = sink.emit({
				v: 1,
				kind: "attempt.start",
				runId: context.runId,
				producerId: "test-producer",
				attemptId: "test-attempt",
				testId: "test-id",
				title: "test title",
				seq: 0,
				timestamp: new Date().toISOString(),
			});
			const error = await emission.then(
				() => undefined,
				(error: unknown) => error,
			);
			await completeManifest(context, "complete");
			return {
				error,
				reportingError,
				manifest: await readManifest(resolve(context.outputDir, context.runId)),
			};
		},
		verify: ({ error, manifest, reportingError }) => {
			expect(error).toBeDefined();
			expect(reportingError).toHaveBeenCalledExactlyOnceWith(
				"Testmints reporting could not write a phase event.",
				error,
			);
			expect(manifest.status).toBe("incomplete");
			expect(manifest.failureFiles).toEqual([
				`producer-${process.pid}-${threadId}.failure.json`,
			]);
		},
	}),
);

async function savedRun(
	scope: ResourceScope,
	fixture: string,
	outcomeExpected: "passed" | "failed",
) {
	scope.defer("Vitest artifacts", () =>
		rm(artifactRoot, { recursive: true, force: true }),
	);
	await rm(artifactRoot, { recursive: true, force: true });
	const outcome = await captureRun([
		"node_modules/vitest/vitest.mjs",
		"run",
		fixture,
		"--config",
		"test/fixtures/reporting.config.ts",
	]);
	const runs = await readdir(artifactRoot);
	if (outcome.passed !== (outcomeExpected === "passed") || runs.length !== 1)
		throw new Error(
			"Inspector fixture did not produce the expected runner outcome and run directory.",
		);
	return resolve(artifactRoot, runs[0] ?? "");
}

for (const scenario of [
	{
		name: "a passing Vitest run shows verification and teardown",
		fixture: "test/fixtures/reporting.case.ts",
		title: "writes an inspectable phase timeline",
		outcome: "passed",
		status: "passed",
		verification: "verify passed",
		exitCode: 0,
	},
	{
		name: "a failed verification keeps its assertion message and successful teardown",
		fixture: "test/fixtures/reporting.failed.case.ts",
		title: "shows verification failure after an exported report is created",
		outcome: "failed",
		status: "FAILED",
		verification: "verify failed — expected",
		exitCode: 1,
	},
] as const) {
	test(
		scenario.name,
		mint({
			setup: ({ scope }) => savedRun(scope, scenario.fixture, scenario.outcome),
			exercise: captureInspector,
			verify: ({ attempts, exitCode }) => {
				expect(attempts).toHaveLength(1);
				const [attempt] = attempts;
				expect(attempt).toContain(
					`${scenario.fixture} > ${scenario.title} — ${scenario.status}`,
				);
				expect(attempt).toContain("setup passed");
				expect(attempt).toContain("exercise passed");
				expect(attempt).toContain(scenario.verification);
				expect(attempt).toContain("teardown passed");
				expect(exitCode).toBe(scenario.exitCode);
			},
		}),
	);
}

test(
	"Vitest reports an afterEach failure on the test and leaves the verified attempt passed",
	mint({
		setup: ({ scope }) =>
			savedRun(scope, "test/fixtures/reporting.hook.case.ts", "failed"),
		exercise: captureInspector,
		verify: ({ attempts, tests, exitCode }) => {
			const [attempt] = attempts;
			expect(attempt).toContain("— passed");
			expect(attempt).toContain("verify passed");
			expect(attempt).not.toContain("could not close the invoice");

			const [testResult] = tests;
			expect(testResult).toContain("— failed");
			expect(testResult).toContain("could not close the invoice");
			expect(exitCode).toBe(1);
		},
	}),
);

for (const scenario of [
	{
		name: "a truncated runner stream retains the preceding test result",
		stream: "runner",
		change: (text: string) => `${text}{"v":`,
		section: "tests",
		retained: ["— passed"],
		warning: "runner.ndjson:2",
	},
	{
		name: "a missing attempt end leaves the verified attempt incomplete",
		stream: "producer",
		change: (text: string) =>
			text.trimEnd().split("\n").slice(0, -1).join("\n"),
		section: "attempts",
		retained: ["— INCOMPLETE", "verify passed"],
		warning: "artifacts are incomplete",
	},
	{
		name: "an unsupported runner version leaves the phase history readable",
		stream: "runner",
		change: (text: string) => JSON.stringify({ ...JSON.parse(text), v: 2 }),
		section: "attempts",
		retained: ["— passed"],
		warning: "Unsupported event version 2",
	},
] as const) {
	test(
		scenario.name,
		mint({
			setup: async ({ scope }) => {
				const directory = await savedRun(
					scope,
					"test/fixtures/reporting.case.ts",
					"passed",
				);
				const file =
					scenario.stream === "runner"
						? "runner.ndjson"
						: (await readManifest(directory)).producerFiles[0];
				if (!file) throw new Error("Missing producer");
				const path = resolve(directory, "events", file);
				const original = await readFile(path, "utf8");
				await writeFile(path, scenario.change(original));
				return directory;
			},
			exercise: captureInspector,
			verify: (report) => {
				const [section] = report[scenario.section];
				for (const detail of scenario.retained)
					expect(section).toContain(detail);
				expect(report.warnings).toContain(scenario.warning);
				expect(report.exitCode).toBe(1);
			},
		}),
	);
}
