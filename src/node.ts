import { readFile } from "node:fs/promises";
import { basename, resolve } from "node:path";
import {
	type AttemptResource,
	summarizeRecording,
} from "./attempt-recording.js";
import type { PhaseEndedEvent, PhaseStatus, TestmintEvent } from "./core.js";
import {
	type RunManifest,
	type RunnerResultEvent,
	readManifest,
} from "./reporting.js";

interface History {
	testId: string;
	attemptId: string;
	title: string;
	events: TestmintEvent[];
	results: RunnerResultEvent[];
}

export type { AttemptResource, ResourceCost } from "./attempt-recording.js";

export type SharedPreparation = Pick<
	Extract<TestmintEvent, { kind: "shared.prepare" }>,
	"preparationId" | "producerId" | "status" | "durationMs"
>;

export interface RunAttempt extends History {
	producerId: string | undefined;
	status: PhaseStatus | "incomplete";
	phases: PhaseEndedEvent[];
	resources: AttemptResource[];
	sharedUses: Extract<TestmintEvent, { kind: "shared.use" }>[];
}

export interface SavedRun {
	manifest: RunManifest;
	attempts: RunAttempt[];
	preparations: SharedPreparation[];
	testResults: RunnerResultEvent[];
	diagnostics: string[];
	incomplete: boolean;
	failed: boolean;
}

function decode(
	line: string,
	runId: string,
): TestmintEvent | RunnerResultEvent {
	const event: TestmintEvent | RunnerResultEvent = JSON.parse(line);
	if (event.v !== 1) throw new Error(`Unsupported event version ${event.v}`);
	if (
		event.runId !== runId ||
		typeof event.testId !== "string" ||
		typeof event.title !== "string" ||
		typeof event.timestamp !== "string" ||
		("error" in event &&
			(typeof event.error?.message !== "string" ||
				typeof event.error.name !== "string")) ||
		("status" in event &&
			!["passed", "failed", "skipped"].includes(event.status))
	)
		throw new Error("Invalid event");
	if (event.kind === "runner.result") {
		if (
			!event.status ||
			(event.attemptId !== undefined && typeof event.attemptId !== "string")
		)
			throw new Error("Invalid runner result");
		return event;
	}
	if (
		typeof event.attemptId !== "string" ||
		typeof event.producerId !== "string" ||
		!Number.isSafeInteger(event.seq)
	)
		throw new Error("Invalid attempt identity");
	switch (event.kind) {
		case "attempt.start":
			return event;
		case "shared.prepare":
			if (
				typeof event.preparationId === "string" &&
				(event.status === "passed" || event.status === "failed") &&
				Number.isFinite(event.durationMs) &&
				event.durationMs >= 0
			)
				return event;
			break;
		case "shared.use":
			if (
				typeof event.preparationId === "string" &&
				(event.mode === "wait" || event.mode === "reuse") &&
				Number.isFinite(event.waitMs) &&
				event.waitMs >= 0
			)
				return event;
			break;
		case "resource.start":
		case "resource.end":
			if (
				!Number.isSafeInteger(event.resourceId) ||
				typeof event.label !== "string" ||
				!["acquire", "release", "defer"].includes(event.operation)
			)
				break;
			if (
				event.kind === "resource.start" ||
				((event.status === "passed" || event.status === "failed") &&
					Number.isFinite(event.durationMs) &&
					event.durationMs >= 0)
			)
				return event;
			break;
		case "attempt.end":
			if (event.status === "passed" || event.status === "failed") return event;
			break;
		case "phase.start":
		case "phase.end":
			if (!["setup", "exercise", "verify", "teardown"].includes(event.phase))
				throw new Error("Invalid phase name");
			if (event.kind === "phase.start") return event;
			if (
				event.status &&
				Number.isFinite(event.durationMs) &&
				event.durationMs >= 0 &&
				(event.reason === undefined || typeof event.reason === "string")
			)
				return event;
	}
	throw new Error("Invalid event");
}

function summarize(history: History, diagnostics: string[]): RunAttempt {
	const { events, results } = history;
	events.sort((a, b) => a.seq - b.seq);
	const { resources, incomplete } = summarizeRecording(events);
	if (incomplete)
		diagnostics.push(
			`Incomplete recording for attempt ${history.attemptId} of ${history.testId}`,
		);
	const first = events[0];
	const last = events.at(-1);
	const phases = events.filter((event) => event.kind === "phase.end");
	let status: RunAttempt["status"] = results[0]?.status ?? "incomplete";
	if (first) {
		status =
			first.kind === "attempt.start" && last?.kind === "attempt.end"
				? last.status
				: "incomplete";
	}
	if (
		status !== "incomplete" &&
		results.some((result) => result.status === "failed")
	)
		status = "failed";
	return {
		...history,
		producerId: first?.producerId,
		phases,
		resources,
		sharedUses: events.filter((event) => event.kind === "shared.use"),
		status,
	};
}

async function loadManifest(directory: string) {
	const manifest = await readManifest(directory);
	if (manifest.v !== 1)
		throw new Error(`Unsupported manifest version ${manifest.v}`);
	if (
		typeof manifest.runId !== "string" ||
		!["running", "complete", "incomplete"].includes(manifest.status) ||
		(manifest.verdict !== undefined &&
			!["passed", "failed", "timedout", "interrupted"].includes(
				manifest.verdict,
			)) ||
		!Array.isArray(manifest.producerFiles) ||
		!manifest.producerFiles.every(
			(file) => typeof file === "string" && basename(file) === file,
		) ||
		!Array.isArray(manifest.failureFiles) ||
		!manifest.failureFiles.every((file) => typeof file === "string")
	)
		throw new Error("Invalid Testmints manifest");

	return manifest;
}

async function* readEvents(
	directory: string,
	manifest: RunManifest,
	diagnostics: string[],
) {
	for (const file of ["runner.ndjson", ...manifest.producerFiles]) {
		let text: string;
		try {
			text = await readFile(resolve(directory, "events", file), "utf8");
		} catch (error) {
			diagnostics.push(`Cannot read ${file}: ${String(error)}`);
			continue;
		}
		for (const [index, line] of text.split("\n").entries()) {
			if (!line) continue;

			try {
				yield decode(line, manifest.runId);
			} catch (error) {
				diagnostics.push(`${file}:${index + 1}: ${String(error)}`);
			}
		}
	}
}

/** Read a saved run without loading a runner. An unreadable or unsupported manifest rejects. */
export async function readRun(directory: string): Promise<SavedRun> {
	const manifest = await loadManifest(directory);
	const diagnostics: string[] = [];
	const preparations = new Map<string, SharedPreparation>();
	const histories = new Map<string, History>();
	const testResults: RunnerResultEvent[] = [];
	for await (const event of readEvents(directory, manifest, diagnostics)) {
		if (event.kind === "shared.prepare") {
			const { preparationId, producerId, status, durationMs } = event;
			if (preparations.has(preparationId))
				diagnostics.push(`Duplicate shared preparation ${preparationId}`);
			preparations.set(preparationId, {
				preparationId,
				producerId,
				status,
				durationMs,
			});
			continue;
		}
		const { testId, attemptId, title } = event;
		if (attemptId === undefined) {
			if (event.kind === "runner.result") testResults.push(event);
			continue;
		}

		const key = JSON.stringify([testId, attemptId]);
		let history = histories.get(key);
		if (!history) {
			history = { testId, attemptId, title, events: [], results: [] };
			histories.set(key, history);
		}
		if (event.kind === "runner.result") history.results.push(event);
		else history.events.push(event);
	}
	const attempts = Array.from(histories.values(), (history) =>
		summarize(history, diagnostics),
	);
	for (const attempt of attempts) {
		for (const use of attempt.sharedUses) {
			if (preparations.get(use.preparationId)?.producerId !== use.producerId)
				diagnostics.push(
					`Missing shared preparation ${use.preparationId} on producer ${use.producerId} for attempt ${attempt.attemptId}`,
				);
		}
		if (attempt.status === "incomplete")
			diagnostics.push(
				`Incomplete attempt ${attempt.attemptId} for ${attempt.testId}`,
			);
	}
	const incomplete =
		diagnostics.length > 0 ||
		manifest.status !== "complete" ||
		manifest.failureFiles.length > 0;
	const failed =
		manifest.verdict === undefined
			? attempts.some((a) => a.status === "failed") ||
				testResults.some((r) => r.status === "failed")
			: manifest.verdict !== "passed";
	return {
		manifest,
		preparations: [...preparations.values()],
		attempts,
		testResults,
		diagnostics,
		incomplete,
		failed,
	};
}
