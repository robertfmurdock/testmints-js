import { execFile } from "node:child_process";
import {
	chmod,
	mkdir,
	readFile,
	rm,
	symlink,
	writeFile,
} from "node:fs/promises";
import { resolve } from "node:path";
import { promisify } from "node:util";
import { threadId } from "node:worker_threads";
import { expect, test, vi } from "vitest";
import type { Reporter } from "vitest/node";
import type { ResourceScope } from "../src/index.js";
import type { ReportingContext } from "../src/reporting.js";
import {
	appendRunnerResult,
	completeManifest,
	NdjsonEventSink,
	readManifest,
	startManifest,
} from "../src/reporting.js";
import { mint, testmintsVitest } from "../src/vitest.js";
import { captureInspector } from "./capture-inspector.js";
import { captureOutcome, failureOf } from "./capture-outcome.js";
import {
	producerEvents,
	recordingIn,
	recordSuite,
	recordVitestRun,
	runnerResults,
	runVitest,
	runVitestWithConfig,
} from "./saved-runs.js";
import { temporaryDirectory } from "./temporary-directory.js";

/** Build the plugin's reporter and context for a real output dir, restoring console.error afterward. */
async function captureReporter(
	scope: ResourceScope,
	outputDir: string,
): Promise<{
	context: ReportingContext;
	reporter: Reporter;
	reportingError: ReturnType<typeof vi.spyOn>;
}> {
	const reportingError = vi
		.spyOn(console, "error")
		.mockImplementation(() => undefined);
	scope.defer("restore console error", () => reportingError.mockRestore());
	const plugin = testmintsVitest({ outputDir });
	if (typeof plugin.config !== "function")
		throw new Error("Expected plugin config hook");
	const config = await plugin.config.call(
		{
			debug: () => undefined,
			error: (message) => {
				throw new Error(String(message));
			},
			info: () => undefined,
			meta: { viteVersion: "0", rollupVersion: "0", rolldownVersion: "0" },
			warn: () => undefined,
		},
		{ test: {} },
		{ mode: "test", command: "serve" },
	);
	const context = config?.test?.provide?.testmints;
	const reporter = Array.isArray(config?.test?.reporters)
		? config.test.reporters[1]
		: undefined;
	if (
		!context ||
		!reporter ||
		typeof reporter !== "object" ||
		Array.isArray(reporter)
	)
		throw new Error("Expected Testmints reporter and context");
	return { context, reporter, reportingError };
}

test(
	"Testmints saves one complete phase timeline alongside the native test result",
	mint({
		setup: ({ scope }) => temporaryDirectory(scope, "Vitest recordings"),
		exercise: (directory) =>
			runVitest(directory, "test/fixtures/reporting.case.ts"),
		verify: async ({ stdout }, directory) => {
			expect(stdout).toContain("test/fixtures/reporting.case.ts");
			const { manifest, events, results } = await recordingIn(directory);
			expect(manifest.status).toBe("complete");
			expect(manifest.verdict).toBe("passed");
			expect(manifest.producerFiles).toHaveLength(1);
			expect(events).toMatchObject([
				{ kind: "attempt.start" },
				{ kind: "phase.start", phase: "setup" },
				{ kind: "phase.end", phase: "setup" },
				{ kind: "phase.start", phase: "exercise" },
				{ kind: "phase.end", phase: "exercise" },
				{ kind: "phase.start", phase: "verify" },
				{ kind: "phase.end", phase: "verify" },
				{ kind: "phase.start", phase: "teardown" },
				{ kind: "phase.end", phase: "teardown" },
				{ kind: "attempt.end", status: "passed" },
			]);
			expect(results).toMatchObject([
				{
					kind: "runner.result",
					testId: events[0]?.testId,
					title: events[0]?.title,
					status: "passed",
				},
			]);
		},
	}),
);

test(
	"an explicit empty reporters list keeps Vitest quiet while Testmints still records the run",
	mint({
		setup: ({ scope }) => temporaryDirectory(scope, "quiet Vitest run"),
		exercise: (directory) =>
			runVitestWithConfig(
				"test/fixtures/reporting.no-reporters.config.ts",
				directory,
				"test/fixtures/reporting.case.ts",
			),
		verify: async ({ stdout, stderr }, directory) => {
			expect(stdout).toBe("");
			expect(stderr).toBe("");
			const { manifest, results } = await recordingIn(directory);
			expect(manifest.status).toBe("complete");
			expect(results).toMatchObject([
				{
					status: "passed",
					title: expect.stringContaining("test/fixtures/reporting.case.ts"),
				},
			]);
		},
	}),
);

test(
	"configured reporters replace the default and each runs once alongside Testmints",
	mint({
		setup: ({ scope }) => temporaryDirectory(scope, "configured reporters run"),
		exercise: (directory) =>
			runVitestWithConfig(
				"test/fixtures/reporting.reporters.config.ts",
				directory,
				"test/fixtures/reporting.case.ts",
			),
		verify: async ({ stdout, stderr }, directory) => {
			expect(stdout).toBe(
				"first configured reporter ran\nsecond configured reporter ran\n",
			);
			expect(stderr).toBe("");
			const { manifest, results } = await recordingIn(directory);
			expect(manifest.status).toBe("complete");
			expect(results).toMatchObject([
				{
					status: "passed",
					title: expect.stringContaining("test/fixtures/reporting.case.ts"),
				},
			]);
		},
	}),
);

test(
	"Testmints records file-qualified titles for minted attempts and skipped results",
	mint({
		setup: ({ scope }) =>
			writeNestedSuite(scope, {
				files: ["alpha.case.ts", "beta.case.ts"],
				suites: ["board", "history"],
				passing: "shared title",
				skipped: "skipped nested",
			}),
		exercise: async ({ root, outputDir, config }) => {
			await promisify(execFile)(
				process.execPath,
				["node_modules/vitest/vitest.mjs", "run", "--config", config],
				{ cwd: root },
			);
			return recordingIn(outputDir);
		},
		verify: ({ events, results }, { files, suites, passing, skipped }) => {
			const attempts = events.filter((event) => event.kind === "attempt.start");
			const prefix = (file: string) => [file, ...suites].join(" > ");
			const expectedPassing = files.map(
				(file) => `${prefix(file)} > ${passing}`,
			);
			const expectedSkipped = files.map(
				(file) => `${prefix(file)} > ${skipped}`,
			);

			expect(attempts.map((attempt) => attempt.title).sort()).toEqual(
				expectedPassing.sort(),
			);
			expect(new Set(attempts.map((attempt) => attempt.attemptId)).size).toBe(
				attempts.length,
			);
			expect(new Set(attempts.map((attempt) => attempt.testId)).size).toBe(
				attempts.length,
			);
			for (const attempt of attempts) {
				expect(results).toContainEqual(
					expect.objectContaining({
						testId: attempt.testId,
						title: attempt.title,
						status: "passed",
					}),
				);
			}
			expect(
				results
					.filter((result) => result.status === "skipped")
					.map((result) => result.title)
					.sort(),
			).toEqual(expectedSkipped.sort());
		},
	}),
);

test(
	"retrying a minted test keeps one test ID and distinct attempt IDs",
	mint({
		setup: async ({ scope }) => {
			const directory = await recordSuite(scope, "passed", [
				{ title: "draws a trend", behavior: "passes on retry" },
			]);
			const manifest = await readManifest(directory);
			const events = (
				await Promise.all(
					manifest.producerFiles.map((file) =>
						producerEvents(resolve(directory, "events", file)),
					),
				)
			).flat();
			return events.filter((event) => event.kind === "attempt.start");
		},
		exercise: (attempts) => attempts,
		verify: (attempts) => {
			expect(attempts).toHaveLength(2);
			expect(new Set(attempts.map((attempt) => attempt.attemptId)).size).toBe(
				2,
			);
			expect(new Set(attempts.map((attempt) => attempt.testId)).size).toBe(1);
		},
	}),
);

test(
	"a Vitest afterAll disposal failure surfaces the shared resource error",
	mint({
		setup: ({ scope }) => temporaryDirectory(scope, "Vitest recordings"),
		exercise: (directory) =>
			captureOutcome(() =>
				runVitest(directory, "test/fixtures/template-disposal.case.ts"),
			),
		verify: (outcome) =>
			expect(String(failureOf(outcome))).toContain(
				"suite could not close the profile service",
			),
	}),
);

test(
	"a producer failure marker makes a completed manifest incomplete",
	mint({
		setup: async ({ scope }) => {
			const outputDir = await temporaryDirectory(
				scope,
				"blocked Vitest producer",
			);
			const reportingError = vi
				.spyOn(console, "error")
				.mockImplementation(() => undefined);
			scope.defer("restore console error", () => reportingError.mockRestore());
			const context = { outputDir, runId: "run-health" };
			await startManifest(context);
			const events = resolve(context.outputDir, context.runId, "events");
			await mkdir(events, { recursive: true });
			const blockedFile = resolve(
				events,
				`producer-${process.pid}-${threadId}.ndjson`,
			);
			await mkdir(blockedFile);
			const sink = new NdjsonEventSink(context);
			return { context, sink, reportingError };
		},
		exercise: async ({ context, sink }) => {
			const outcome = await captureOutcome(() =>
				sink.emit({
					v: 1,
					kind: "attempt.start",
					runId: context.runId,
					producerId: "test-producer",
					attemptId: "test-attempt",
					testId: "test-id",
					title: "test title",
					seq: 0,
					timestamp: new Date().toISOString(),
				}),
			);
			await completeManifest(context, "complete");
			return outcome;
		},
		verify: async (outcome, { context, reportingError }) => {
			const manifest = await readManifest(
				resolve(context.outputDir, context.runId),
			);
			const error = failureOf(outcome);
			if (!(error instanceof Error)) throw new Error("Expected an Error");
			const marker = JSON.parse(
				await readFile(
					resolve(
						context.outputDir,
						context.runId,
						"events",
						`producer-${process.pid}-${threadId}.failure.json`,
					),
					"utf8",
				),
			);
			expect(error).toBeDefined();
			expect(reportingError).toHaveBeenCalledExactlyOnceWith(
				"Testmints reporting could not write a phase event.",
				error,
			);
			expect(marker).toEqual({ name: error.name, message: error.message });
			expect(manifest.status).toBe("incomplete");
			expect(manifest.producerFiles).toEqual([]);
			expect(manifest.failureFiles).toEqual([
				`producer-${process.pid}-${threadId}.failure.json`,
			]);
			expect(manifest).not.toHaveProperty("verdict");
		},
	}),
);

test(
	"a started manifest is running before it is completed",
	mint({
		setup: async ({ scope }) => {
			const outputDir = await temporaryDirectory(scope, "running manifest");
			const context = { outputDir, runId: "run-running" };
			await startManifest(context);
			return await readManifest(resolve(outputDir, context.runId));
		},
		exercise: (manifest) => manifest,
		verify: (manifest) => {
			expect(manifest).toMatchObject({
				status: "running",
				producerFiles: [],
				failureFiles: [],
			});
			expect(manifest).not.toHaveProperty("verdict");
		},
	}),
);

test(
	"a completeManifest write failure is reported instead of thrown",
	mint({
		setup: async ({ scope }) => {
			const outputDir = await temporaryDirectory(scope, "unwritable manifest");
			const context = { outputDir, runId: "run-unwritable-manifest" };
			await startManifest(context);
			const manifestPath = resolve(
				context.outputDir,
				context.runId,
				"manifest.json",
			);
			await rm(manifestPath, { force: true });
			await mkdir(manifestPath, { recursive: true });
			const reportingError = vi
				.spyOn(console, "error")
				.mockImplementation(() => undefined);
			scope.defer("restore console error", () => reportingError.mockRestore());
			return { context, reportingError };
		},
		exercise: async ({ context }) => {
			await captureOutcome(() =>
				completeManifest(context, "complete", "passed"),
			);
		},
		verify: async (_, { reportingError }) => {
			expect(reportingError).toHaveBeenCalledExactlyOnceWith(
				"Testmints reporting could not finalize its artifacts.",
				expect.any(Error),
			);
		},
	}),
);

test(
	"a producer failure after saving an event makes the manifest incomplete",
	mint({
		setup: async ({ scope }) => {
			const outputDir = await temporaryDirectory(
				scope,
				"partial producer failure",
			);
			const context = { outputDir, runId: "run-partial" };
			const event = (attemptId: string, seq: number) => ({
				v: 1 as const,
				kind: "attempt.start" as const,
				runId: context.runId,
				producerId: "test-producer",
				attemptId,
				testId: "test-id",
				title: "test title",
				seq,
				timestamp: new Date().toISOString(),
			});
			await startManifest(context);
			const sink = new NdjsonEventSink(context);
			await sink.emit(event("saved-attempt", 0));
			const events = resolve(outputDir, context.runId, "events");
			const producerPath = resolve(
				events,
				`producer-${process.pid}-${threadId}.ndjson`,
			);
			await chmod(producerPath, 0o444);
			await chmod(events, 0o555);
			scope.defer("restore producer file", () => chmod(producerPath, 0o644));
			scope.defer("restore events directory", () => chmod(events, 0o755));
			const reportingError = vi
				.spyOn(console, "error")
				.mockImplementation(() => undefined);
			scope.defer("restore console error", () => reportingError.mockRestore());
			return { context, sink, event, reportingError };
		},
		exercise: async ({ context, sink, event }) => {
			const outcome = await captureOutcome(() =>
				sink.emit(event("failed-attempt", 1)),
			);
			await completeManifest(context, "complete");
			return {
				error: failureOf(outcome),
				manifest: await readManifest(resolve(context.outputDir, context.runId)),
			};
		},
		verify: ({ error, manifest }, { reportingError }) => {
			expect(error).toBeDefined();
			expect(reportingError).toHaveBeenCalledTimes(1);
			expect(manifest).toMatchObject({
				status: "incomplete",
				producerFiles: [`producer-${process.pid}-${threadId}.ndjson`],
				failureFiles: [`producer-${process.pid}-${threadId}.failure.json`],
			});
		},
	}),
);

test(
	"completing a manifest with no events keeps empty manifest lists",
	mint({
		setup: async ({ scope }) => {
			const outputDir = await temporaryDirectory(scope, "empty Vitest run");
			const context = { outputDir, runId: "run-empty" };
			await startManifest(context);
			await completeManifest(context, "complete", "passed");
			return {
				manifest: await readManifest(resolve(outputDir, context.runId)),
			};
		},
		exercise: ({ manifest }) => manifest,
		verify: (manifest) => {
			expect(manifest).toMatchObject({
				status: "complete",
				verdict: "passed",
				producerFiles: [],
				failureFiles: [],
			});
		},
	}),
);

test(
	"a missing events directory makes a completed manifest incomplete",
	mint({
		setup: async ({ scope }) => {
			const outputDir = await temporaryDirectory(scope, "missing events");
			const context = { outputDir, runId: "run-missing-events" };
			await startManifest(context);
			await rm(resolve(outputDir, context.runId, "events"), {
				recursive: true,
				force: true,
			});
			await completeManifest(context, "complete", "passed");
			return await readManifest(resolve(outputDir, context.runId));
		},
		exercise: (manifest) => manifest,
		verify: (manifest) => {
			expect(manifest).toMatchObject({
				status: "incomplete",
				verdict: "passed",
				producerFiles: [],
				failureFiles: [],
			});
		},
	}),
);

test(
	"an unreadable run directory makes a completed manifest incomplete",
	mint({
		setup: async ({ scope }) => {
			const outputDir = await temporaryDirectory(scope, "unreadable run root");
			const context = { outputDir, runId: "run-unreadable-root" };
			await startManifest(context);
			const runDirectory = resolve(outputDir, context.runId);
			await chmod(runDirectory, 0o311);
			scope.defer("restore run directory", () => chmod(runDirectory, 0o755));
			await completeManifest(context, "complete", "passed");
			return await readManifest(runDirectory);
		},
		exercise: (manifest) => manifest,
		verify: (manifest) => {
			expect(manifest).toMatchObject({
				status: "incomplete",
				verdict: "passed",
				producerFiles: [],
				failureFiles: [],
			});
		},
	}),
);

for (const scenario of [
	{
		name: "a producer failure still reaches the manifest when the events directory is read-only",
		mode: 0o555,
	},
	{
		name: "a producer failure still reaches the manifest when the events directory is unreadable",
		mode: 0o000,
	},
] as const) {
	test(
		scenario.name,
		mint({
			setup: async ({ scope }) => {
				const outputDir = await temporaryDirectory(
					scope,
					"restricted events directory",
				);
				const reportingError = vi
					.spyOn(console, "error")
					.mockImplementation(() => undefined);
				scope.defer("restore console error", () =>
					reportingError.mockRestore(),
				);
				const context = { outputDir, runId: "run-restricted" };
				await startManifest(context);
				const events = resolve(context.outputDir, context.runId, "events");
				await chmod(events, scenario.mode);
				scope.defer("restore events directory", () => chmod(events, 0o755));
				const sink = new NdjsonEventSink(context);
				return { context, sink };
			},
			exercise: async ({ context, sink }) => {
				const outcome = await captureOutcome(() =>
					sink.emit({
						v: 1,
						kind: "attempt.start",
						runId: context.runId,
						producerId: "test-producer",
						attemptId: "test-attempt",
						testId: "test-id",
						title: "test title",
						seq: 0,
						timestamp: new Date().toISOString(),
					}),
				);
				await completeManifest(context, "complete");
				return {
					error: failureOf(outcome),
					manifest: await readManifest(
						resolve(context.outputDir, context.runId),
					),
				};
			},
			verify: ({ error, manifest }) => {
				expect(error).toBeDefined();
				expect(manifest.status).toBe("incomplete");
				expect(manifest.producerFiles).toEqual([]);
				expect(manifest.failureFiles).toEqual([
					`producer-${process.pid}-${threadId}.failure.json`,
				]);
			},
		}),
	);
}

test(
	"runner results keep error names and messages and stringify values without a message",
	mint({
		setup: async ({ scope }) => {
			const outputDir = await temporaryDirectory(scope, "runner error detail");
			const context = { outputDir, runId: "run-error" };
			await startManifest(context);
			await appendRunnerResult(context, {
				testId: "test-1",
				title: "report.test.ts > validates the invoice",
				status: "failed",
				error: new TypeError("invoice total is missing"),
			});
			await appendRunnerResult(context, {
				testId: "test-2",
				title: "report.test.ts > closes the invoice",
				status: "failed",
				error: { code: 42, detail: "invoice missing" },
			});
			await appendRunnerResult(context, {
				testId: "test-3",
				title: "report.test.ts > sends the invoice",
				status: "failed",
				error: {
					name: "InvoiceError",
					message: "the invoice was rejected",
					code: 43,
				},
			});
			return await readFile(
				resolve(outputDir, context.runId, "events", "runner.ndjson"),
				"utf8",
			);
		},
		exercise: (events) =>
			events
				.trim()
				.split("\n")
				.map((line) => JSON.parse(line)),
		verify: (events) => {
			expect(events).toMatchObject([
				{
					status: "failed",
					error: { name: "TypeError", message: "invoice total is missing" },
				},
				{
					status: "failed",
					error: {
						name: "Error",
						message: '{"code":42,"detail":"invoice missing"}',
					},
				},
				{
					status: "failed",
					error: {
						name: "InvoiceError",
						message: "the invoice was rejected",
					},
				},
			]);
		},
	}),
);

test(
	"a runner result still saves after its events directory is removed",
	mint({
		setup: async ({ scope }) => {
			const outputDir = await temporaryDirectory(
				scope,
				"removed runner results",
			);
			const context = { outputDir, runId: "run-runner-recreated" };
			await startManifest(context);
			const directory = resolve(outputDir, context.runId);
			await rm(resolve(directory, "events"), { recursive: true, force: true });
			return { context, directory };
		},
		exercise: async ({ context, directory }) => {
			await appendRunnerResult(context, {
				testId: "test-1",
				title: "report.test.ts > downloads the invoice",
				status: "passed",
			});
			await completeManifest(context, "complete", "passed");
			return {
				results: await runnerResults(directory),
				manifest: await readManifest(directory),
			};
		},
		verify: ({ results, manifest }) => {
			expect(results).toMatchObject([
				{
					kind: "runner.result",
					testId: "test-1",
					status: "passed",
				},
			]);
			expect(manifest).toMatchObject({
				status: "complete",
				verdict: "passed",
				producerFiles: [],
				failureFiles: [],
			});
		},
	}),
);

test(
	"repeated producer failures are logged once while the marker is pending and after it persists",
	mint({
		setup: async ({ scope }) => {
			const outputDir = await temporaryDirectory(
				scope,
				"repeated producer failure",
			);
			const reportingError = vi
				.spyOn(console, "error")
				.mockImplementation(() => undefined);
			scope.defer("restore console error", () => reportingError.mockRestore());
			const context = { outputDir, runId: "run-repeated" };
			await startManifest(context);
			const events = resolve(outputDir, context.runId, "events");
			await chmod(events, 0o555);
			scope.defer("restore events directory", () => chmod(events, 0o755));
			return { context, reportingError };
		},
		exercise: async ({ context }) => {
			const emit = (attemptId: string, seq: number) =>
				new NdjsonEventSink(context).emit({
					v: 1,
					kind: "attempt.start",
					runId: context.runId,
					producerId: "test-producer",
					attemptId,
					testId: `test-${attemptId}`,
					title: "test title",
					seq,
					timestamp: new Date().toISOString(),
				});
			const failures = await Promise.all([
				captureOutcome(() => emit("first", 0)),
				captureOutcome(() => emit("second", 1)),
			]);
			failures.push(await captureOutcome(() => emit("third", 2)));
			await completeManifest(context, "complete");
			return {
				errors: failures.map((failure) => failureOf(failure)),
				manifest: await readManifest(resolve(context.outputDir, context.runId)),
				marker: JSON.parse(
					await readFile(
						resolve(
							context.outputDir,
							context.runId,
							`producer-${process.pid}-${threadId}.failure.json`,
						),
						"utf8",
					),
				),
			};
		},
		verify: ({ errors, manifest, marker }, { reportingError }) => {
			expect(errors.every((error) => error !== undefined)).toBe(true);
			expect(reportingError).toHaveBeenCalledTimes(1);
			expect(marker).toMatchObject({
				name: "Error",
				message: expect.stringContaining("EACCES"),
			});
			expect(manifest.status).toBe("incomplete");
			expect(manifest.failureFiles).toEqual([
				`producer-${process.pid}-${threadId}.failure.json`,
			]);
		},
	}),
);

test(
	"a new run start clears failure dedup so a repeated failure is logged again",
	mint({
		setup: async ({ scope }) => {
			const outputDir = await temporaryDirectory(
				scope,
				"repeated run producer failure",
			);
			const reportingError = vi
				.spyOn(console, "error")
				.mockImplementation(() => undefined);
			scope.defer("restore console error", () => reportingError.mockRestore());
			const context = { outputDir, runId: "run-repeated-run" };
			await startManifest(context);
			const events = resolve(outputDir, context.runId, "events");
			await chmod(events, 0o555);
			scope.defer("restore events directory", () => chmod(events, 0o755));
			return { context, reportingError };
		},
		exercise: async ({ context }) => {
			const emit = (attemptId: string, seq: number) =>
				new NdjsonEventSink(context).emit({
					v: 1,
					kind: "attempt.start",
					runId: context.runId,
					producerId: "test-producer",
					attemptId,
					testId: `test-${attemptId}`,
					title: "test title",
					seq,
					timestamp: new Date().toISOString(),
				});
			await captureOutcome(() => emit("first", 0));
			await startManifest(context);
			await captureOutcome(() => emit("second", 1));
			await completeManifest(context, "complete");
			return {
				manifest: await readManifest(resolve(context.outputDir, context.runId)),
			};
		},
		verify: ({ manifest }, { reportingError }) => {
			expect(reportingError).toHaveBeenCalledTimes(2);
			expect(manifest.status).toBe("incomplete");
		},
	}),
);

test(
	"a later producer failure retries a marker that could not be written earlier",
	mint({
		setup: async ({ scope }) => {
			const outputDir = await temporaryDirectory(
				scope,
				"temporarily blocked producer",
			);
			const context = { outputDir, runId: "run-blocked" };
			await startManifest(context);
			const events = resolve(outputDir, context.runId, "events");
			const runDirectory = resolve(outputDir, context.runId);
			await chmod(events, 0o555);
			await chmod(runDirectory, 0o555);
			scope.defer("restore events directory", () => chmod(events, 0o755));
			scope.defer("restore run directory", () => chmod(runDirectory, 0o755));
			const reportingError = vi
				.spyOn(console, "error")
				.mockImplementation(() => undefined);
			scope.defer("restore console error", () => reportingError.mockRestore());
			return {
				context,
				events,
				runDirectory,
				reportingError,
				sink: new NdjsonEventSink(context),
			};
		},
		exercise: async ({ context, runDirectory, sink }) => {
			const emit = (attemptId: string, seq: number) =>
				sink.emit({
					v: 1,
					kind: "attempt.start",
					runId: context.runId,
					producerId: "test-producer",
					attemptId,
					testId: `test-${attemptId}`,
					title: "test title",
					seq,
					timestamp: new Date().toISOString(),
				});
			const failures = [await captureOutcome(() => emit("first", 0))];
			await chmod(runDirectory, 0o755);
			failures.push(await captureOutcome(() => emit("second", 1)));
			await completeManifest(context, "complete");
			return {
				errors: failures.map((failure) => failureOf(failure)),
				marker: JSON.parse(
					await readFile(
						resolve(
							runDirectory,
							`producer-${process.pid}-${threadId}.failure.json`,
						),
						"utf8",
					),
				),
				manifest: await readManifest(runDirectory),
			};
		},
		verify: ({ errors, marker, manifest }, { reportingError }) => {
			expect(errors[0]).toBeDefined();
			expect(errors[1]).toBeDefined();
			expect(reportingError).toHaveBeenCalledTimes(2);
			expect(marker).toMatchObject({
				name: "Error",
				message: expect.stringContaining("EACCES"),
			});
			expect(manifest).toMatchObject({
				status: "incomplete",
				failureFiles: [`producer-${process.pid}-${threadId}.failure.json`],
			});
		},
	}),
);

test(
	"a failed first producer emit makes the sink retry setup",
	mint({
		setup: async ({ scope }) => {
			const outputDir = await temporaryDirectory(
				scope,
				"temporarily missing events",
			);
			const context = { outputDir, runId: "run-sink-retry" };
			await startManifest(context);
			const events = resolve(outputDir, context.runId, "events");
			const runDirectory = resolve(outputDir, context.runId);
			await rm(events, { recursive: true, force: true });
			await chmod(runDirectory, 0o555);
			scope.defer("restore run directory", () => chmod(runDirectory, 0o755));
			const reportingError = vi
				.spyOn(console, "error")
				.mockImplementation(() => undefined);
			scope.defer("restore console error", () => reportingError.mockRestore());
			return {
				context,
				events,
				runDirectory,
				reportingError,
				sink: new NdjsonEventSink(context),
			};
		},
		exercise: async ({ context, events, runDirectory, sink }) => {
			const event = (attemptId: string, seq: number) => ({
				v: 1 as const,
				kind: "attempt.start" as const,
				runId: context.runId,
				producerId: "test-producer",
				attemptId,
				testId: `test-${attemptId}`,
				title: "test title",
				seq,
				timestamp: new Date().toISOString(),
			});
			const outcome = await captureOutcome(() => sink.emit(event("first", 0)));
			await chmod(runDirectory, 0o755);
			await sink.emit(event("second", 1));
			return {
				error: failureOf(outcome),
				events: await producerEvents(
					resolve(events, `producer-${process.pid}-${threadId}.ndjson`),
				),
			};
		},
		verify: ({ error, events }, { reportingError }) => {
			expect(error).toBeDefined();
			expect(reportingError).toHaveBeenCalledTimes(1);
			expect(events).toMatchObject([
				{ kind: "attempt.start", attemptId: "second" },
			]);
		},
	}),
);

test(
	"a producer sink recreates an events directory removed after setup",
	mint({
		setup: async ({ scope }) => {
			const outputDir = await temporaryDirectory(
				scope,
				"removed events directory",
			);
			const context = { outputDir, runId: "run-events-removed" };
			await startManifest(context);
			const runDirectory = resolve(outputDir, context.runId);
			const events = resolve(runDirectory, "events");
			const sink = new NdjsonEventSink(context);
			const event = (attemptId: string, seq: number) => ({
				v: 1 as const,
				kind: "attempt.start" as const,
				runId: context.runId,
				producerId: "test-producer",
				attemptId,
				testId: `test-${attemptId}`,
				title: "test title",
				seq,
				timestamp: new Date().toISOString(),
			});
			await sink.emit(event("first", 0));
			const reportingError = vi
				.spyOn(console, "error")
				.mockImplementation(() => undefined);
			scope.defer("restore console error", () => reportingError.mockRestore());
			return { context, runDirectory, events, sink, event, reportingError };
		},
		exercise: async ({ context, runDirectory, events, sink, event }) => {
			await rm(events, { recursive: true, force: true });
			const failed = await captureOutcome(() => sink.emit(event("second", 1)));
			await sink.emit(event("third", 2));
			await completeManifest(context, "complete");
			return {
				error: failureOf(failed),
				producerEvents: await producerEvents(
					resolve(events, `producer-${process.pid}-${threadId}.ndjson`),
				),
				manifest: await readManifest(runDirectory),
			};
		},
		verify: ({ error, producerEvents, manifest }, { reportingError }) => {
			expect(error).toBeDefined();
			expect(reportingError).toHaveBeenCalledTimes(1);
			expect(producerEvents).toMatchObject([
				{ kind: "attempt.start", attemptId: "third" },
			]);
			expect(manifest).toMatchObject({
				status: "incomplete",
				producerFiles: [`producer-${process.pid}-${threadId}.ndjson`],
				failureFiles: [`producer-${process.pid}-${threadId}.failure.json`],
			});
		},
	}),
);

test(
	"a producer failure marker remains after its events directory is removed",
	mint({
		setup: async ({ scope }) => {
			const outputDir = await temporaryDirectory(
				scope,
				"removed failure marker",
			);
			const context = { outputDir, runId: "run-marker-survives" };
			await startManifest(context);
			const directory = resolve(outputDir, context.runId);
			const events = resolve(directory, "events");
			const producerPath = resolve(
				events,
				`producer-${process.pid}-${threadId}.ndjson`,
			);
			await mkdir(producerPath);
			const reportingError = vi
				.spyOn(console, "error")
				.mockImplementation(() => undefined);
			scope.defer("restore console error", () => reportingError.mockRestore());
			const sink = new NdjsonEventSink(context);
			const event = {
				v: 1 as const,
				kind: "attempt.start" as const,
				runId: context.runId,
				producerId: "test-producer",
				attemptId: "saved-after-removal",
				testId: "test-id",
				title: "test title",
				seq: 1,
				timestamp: new Date().toISOString(),
			};
			return {
				context,
				directory,
				events,
				producerPath,
				sink,
				event,
				reportingError,
			};
		},
		exercise: async ({
			context,
			directory,
			events,
			producerPath,
			sink,
			event,
		}) => {
			const failed = await captureOutcome(() =>
				sink.emit({ ...event, attemptId: "failed", seq: 0 }),
			);
			await rm(events, { recursive: true, force: true });
			await sink.emit(event);
			await completeManifest(context, "complete");
			return {
				error: failureOf(failed),
				producerEvents: await producerEvents(producerPath),
				manifest: await readManifest(directory),
			};
		},
		verify: ({ error, producerEvents, manifest }, { reportingError }) => {
			expect(error).toBeDefined();
			expect(reportingError).toHaveBeenCalledTimes(1);
			expect(producerEvents).toMatchObject([
				{ kind: "attempt.start", attemptId: "saved-after-removal" },
			]);
			expect(manifest).toMatchObject({
				status: "incomplete",
				producerFiles: [`producer-${process.pid}-${threadId}.ndjson`],
				failureFiles: [`producer-${process.pid}-${threadId}.failure.json`],
			});
		},
	}),
);

test(
	"a pending Vitest result does not produce a runner result",
	mint({
		setup: async ({ scope }) => {
			const outputDir = await temporaryDirectory(scope, "pending result");
			const { context, reporter, reportingError } = await captureReporter(
				scope,
				outputDir,
			);
			await reporter.onTestRunStart?.([]);
			await reporter.onTestCaseResult?.({
				id: "test-1",
				fullName: "downloads a report",
				module: { relativeModuleId: "report.test.ts" },
				result: () => ({ state: "pending", errors: undefined }),
			} as Parameters<NonNullable<typeof reporter.onTestCaseResult>>[0]);
			await reporter.onTestRunEnd?.([], [], "passed");
			return { context, reportingError };
		},
		exercise: async ({ context }) => {
			const runnerPath = resolve(
				context.outputDir,
				context.runId,
				"events",
				"runner.ndjson",
			);
			try {
				await readFile(runnerPath, "utf8");
				return { runnerResultExists: true };
			} catch {
				return { runnerResultExists: false };
			}
		},
		verify: ({ runnerResultExists }, { reportingError }) => {
			expect(runnerResultExists).toBe(false);
			expect(reportingError).not.toHaveBeenCalled();
		},
	}),
);

test(
	"the reporter finalizes an incomplete manifest after a runner result cannot be written",
	mint({
		setup: async ({ scope }) => {
			const outputDir = await temporaryDirectory(
				scope,
				"blocked Vitest runner",
			);
			const { context, reporter, reportingError } = await captureReporter(
				scope,
				outputDir,
			);
			await reporter.onTestRunStart?.([]);
			await mkdir(
				resolve(context.outputDir, context.runId, "events", "runner.ndjson"),
				{ recursive: true },
			);
			return { context, reporter, reportingError };
		},
		exercise: async ({ reporter }) => {
			await reporter.onTestCaseResult?.({
				id: "test-1",
				fullName: "downloads a report",
				module: { relativeModuleId: "report.test.ts" },
				result: () => ({ state: "passed", errors: undefined }),
			} as Parameters<NonNullable<typeof reporter.onTestCaseResult>>[0]);
			await reporter.onTestRunEnd?.([], [], "passed");
		},
		verify: async (_, { context, reportingError }) => {
			const manifest = await readManifest(
				resolve(context.outputDir, context.runId),
			);
			expect(manifest.status).toBe("incomplete");
			expect(reportingError).toHaveBeenCalledExactlyOnceWith(
				"Testmints reporting could not record a Vitest outcome.",
				expect.any(Error),
			);
		},
	}),
);

test(
	"a reporter that cannot create its manifest finalizes the run as incomplete",
	mint({
		setup: async ({ scope }) => {
			const outputDir = await temporaryDirectory(
				scope,
				"blocked manifest start",
			);
			const { context, reporter, reportingError } = await captureReporter(
				scope,
				outputDir,
			);
			const runDirectory = resolve(outputDir, context.runId);
			await mkdir(resolve(runDirectory, "manifest.json"), {
				recursive: true,
			});
			return { context, reporter, reportingError, runDirectory };
		},
		exercise: async ({ reporter, runDirectory }) => {
			await reporter.onTestRunStart?.([]);
			await rm(resolve(runDirectory, "manifest.json"), {
				recursive: true,
				force: true,
			});
			await reporter.onTestRunEnd?.([], [], "passed");
		},
		verify: async (_, { context, reportingError }) => {
			const manifest = await readManifest(
				resolve(context.outputDir, context.runId),
			);
			expect(manifest).toMatchObject({
				status: "incomplete",
				verdict: "passed",
				producerFiles: [],
				failureFiles: [],
			});
			expect(reportingError).toHaveBeenCalledExactlyOnceWith(
				"Testmints reporting could not create its artifact directory.",
				expect.any(Error),
			);
		},
	}),
);

test(
	"a manifest finalization write failure is reported",
	mint({
		setup: async ({ scope }) => {
			const outputDir = await temporaryDirectory(
				scope,
				"blocked final manifest",
			);
			const { context, reporter, reportingError } = await captureReporter(
				scope,
				outputDir,
			);
			await reporter.onTestRunStart?.([]);
			const manifestPath = resolve(
				context.outputDir,
				context.runId,
				"manifest.json",
			);
			await rm(manifestPath, { force: true });
			await mkdir(manifestPath);
			return { context, reporter, reportingError };
		},
		exercise: async ({ reporter }) => {
			await reporter.onTestRunEnd?.([], [], "passed");
		},
		verify: (_, { reportingError }) => {
			expect(reportingError).toHaveBeenCalledExactlyOnceWith(
				"Testmints reporting could not finalize its artifacts.",
				expect.any(Error),
			);
		},
	}),
);

for (const scenario of [
	{
		name: "a passing Vitest run shows verification and teardown",
		fixture: "test/fixtures/reporting.case.ts",
		title: "downloads a member report",
		outcome: "passed",
		status: "passed",
		verdict: "passed",
		verification: ["verify passed"],
		exitCode: 0,
	},
	{
		name: "a failed verification keeps its assertion message and successful teardown",
		fixture: "test/fixtures/reporting.failed.case.ts",
		title: "the downloaded report belongs to the requested member",
		outcome: "failed",
		status: "FAILED",
		verdict: "failed",
		verification: ["verify failed — expected", "Member: Grace", "Member: Ada"],
		exitCode: 1,
	},
] as const) {
	test(
		scenario.name,
		mint({
			setup: async ({ scope }) => {
				const directory = await recordVitestRun(
					scope,
					scenario.outcome,
					scenario.fixture,
				);
				return {
					directory,
					manifest: await readManifest(directory),
					results: await runnerResults(directory),
				};
			},
			exercise: ({ directory }) => captureInspector(directory),
			verify: ({ attempts, exitCode }, { manifest, results }) => {
				expect(manifest.verdict).toBe(scenario.verdict);
				if (scenario.outcome === "failed")
					expect(results).toMatchObject([
						{
							status: "failed",
							error: {
								name: "AssertionError",
								message: expect.stringContaining(
									"expected 'Member: Grace' to be 'Member: Ada'",
								),
							},
						},
					]);
				expect(attempts).toHaveLength(1);
				const [attempt] = attempts;
				expect(attempt).toContain(
					`${scenario.fixture} > ${scenario.title} — ${scenario.status}`,
				);
				expect(attempt).toContain("setup passed");
				expect(attempt).toContain("exercise passed");
				for (const detail of scenario.verification)
					expect(attempt).toContain(detail);
				expect(attempt).toContain("teardown passed");
				expect(exitCode).toBe(scenario.exitCode);
			},
		}),
	);
}

test(
	"inspect falls back to the test-level hook failure when the manifest has no verdict",
	mint({
		setup: async ({ scope }) => {
			const directory = await recordVitestRun(
				scope,
				"failed",
				"test/fixtures/reporting.hook.case.ts",
			);
			const manifest = await readManifest(directory);
			delete manifest.verdict;
			await writeFile(
				resolve(directory, "manifest.json"),
				JSON.stringify(manifest),
			);
			return directory;
		},
		exercise: captureInspector,
		verify: ({ attempts, tests, exitCode, warnings }) => {
			const [attempt] = attempts;
			const [result] = tests;
			expect(attempt).toContain("— passed");
			expect(attempt).toContain("verify passed");
			expect(attempt).not.toContain("could not close the invoice");
			expect(result).toContain("— failed");
			expect(result).toContain("could not close the invoice");
			expect(warnings).toBe("");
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
		name: "an unsupported runner event version warns while producer phases stay readable",
		stream: "runner",
		change: (text: string) => JSON.stringify({ ...JSON.parse(text), v: 2 }),
		section: "attempts",
		retained: [
			"— passed",
			"setup passed",
			"exercise passed",
			"verify passed",
			"teardown passed",
		],
		warning: "Unsupported event version 2",
	},
] as const) {
	test(
		scenario.name,
		mint({
			setup: async ({ scope }) => {
				const directory = await recordVitestRun(
					scope,
					"passed",
					"test/fixtures/reporting.case.ts",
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

async function writeNestedSuite(
	scope: ResourceScope,
	spec: {
		files: string[];
		suites: string[];
		passing: string;
		skipped: string;
	},
) {
	const root = await temporaryDirectory(scope, "nested Vitest suite");
	const outputDir = resolve(root, "runs");
	const config = resolve(root, "vitest.config.ts");
	const pluginPath = JSON.stringify(resolve("src/vitest.ts"));
	await writeFile(resolve(root, "package.json"), '{"type":"module"}\n');
	await symlink(
		resolve("node_modules"),
		resolve(root, "node_modules"),
		"junction",
	);
	await writeFile(
		config,
		`import { defineConfig } from "vitest/config";
import { testmintsVitest } from ${pluginPath};
export default defineConfig({
	test: { include: ["*.case.ts"] },
	plugins: [testmintsVitest({ outputDir: ${JSON.stringify(outputDir)} })],
});
`,
	);
	const body = `test(${JSON.stringify(spec.passing)}, mint({ setup: () => 1, exercise: (n) => n, verify: (n) => expect(n).toBe(1) }));
test.skip(${JSON.stringify(spec.skipped)}, () => {});`;
	const wrapped = spec.suites.reduceRight(
		(inner, name) => `describe(${JSON.stringify(name)}, () => {\n${inner}\n});`,
		body,
	);
	for (const file of spec.files) {
		await writeFile(
			resolve(root, file),
			`import { describe, expect, test } from "vitest";
import { mint } from ${pluginPath};
${wrapped}
`,
		);
	}
	return { root, outputDir, config, ...spec };
}
