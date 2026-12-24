import {
	appendFile,
	mkdir,
	readdir,
	readFile,
	writeFile,
} from "node:fs/promises";
import { resolve } from "node:path";
import { threadId } from "node:worker_threads";

import type { EventSink, TestmintEvent } from "./core.js";

export interface ReportingContext {
	readonly outputDir: string;
	readonly runId: string;
}

export interface RunManifest {
	v: 1;
	runId: string;
	status: "running" | "complete" | "incomplete";
	verdict?: "passed" | "failed" | "timedout" | "interrupted";
	producerFiles: string[];
	failureFiles: string[];
}

export interface RunnerResultEvent {
	v: 1;
	kind: "runner.result";
	attemptId?: string;
	runId: string;
	testId: string;
	title: string;
	status: "passed" | "failed" | "skipped";
	timestamp: string;
	error?: { name: string; message: string };
}

function producerFile(context: ReportingContext): string {
	return resolve(
		context.outputDir,
		context.runId,
		"events",
		`producer-${process.pid}-${threadId}.ndjson`,
	);
}

function failureFileName(): string {
	return `producer-${process.pid}-${threadId}.failure.json`;
}

function producerFailureFile(context: ReportingContext): string {
	return resolve(context.outputDir, context.runId, "events", failureFileName());
}

function fallbackFailureFile(context: ReportingContext): string {
	return resolve(context.outputDir, context.runId, failureFileName());
}

const reportedProducerFailures = new Set<string>();
const pendingProducerFailures = new Set<string>();

/** A Node-only, append-only sink; each Vitest worker owns its output file. */
export class NdjsonEventSink implements EventSink {
	readonly #file: string;
	#ready: Promise<void> | undefined;

	constructor(private readonly context: ReportingContext) {
		this.#file = producerFile(context);
	}

	async emit(event: TestmintEvent): Promise<void> {
		try {
			this.#ready ??= mkdir(resolve(this.#file, ".."), {
				recursive: true,
			}).then(() => undefined);
			await this.#ready;
			await appendFile(this.#file, `${JSON.stringify(event)}\n`, "utf8");
		} catch (error) {
			this.#ready = undefined;
			await this.recordFailure(error);
			throw error;
		}
	}

	private async recordFailure(error: unknown): Promise<void> {
		const failureFile = producerFailureFile(this.context);
		if (
			reportedProducerFailures.has(failureFile) ||
			pendingProducerFailures.has(failureFile)
		)
			return;
		pendingProducerFailures.add(failureFile);
		console.error("Testmints reporting could not write a phase event.", error);
		const detail = JSON.stringify(runnerError(error));
		let persisted = false;
		try {
			// Save the marker with the events and at the run root so neither is lost when the
			// events directory is removed.
			for (const path of [failureFile, fallbackFailureFile(this.context)]) {
				try {
					await writeFile(path, detail, "utf8");
					persisted = true;
				} catch {
					// Known limit: when no location is writable, such as a full disk or read-only run
					// directory, the failure marker cannot persist and the manifest may stay complete.
				}
			}
		} finally {
			pendingProducerFailures.delete(failureFile);
		}
		if (persisted) reportedProducerFailures.add(failureFile);
	}
}

export async function startManifest(context: ReportingContext): Promise<void> {
	reportedProducerFailures.clear();
	pendingProducerFailures.clear();
	const directory = resolve(context.outputDir, context.runId);
	await mkdir(resolve(directory, "events"), { recursive: true });
	await writeFile(
		resolve(directory, "manifest.json"),
		JSON.stringify({
			v: 1,
			runId: context.runId,
			status: "running",
			producerFiles: [],
			failureFiles: [],
		} satisfies RunManifest),
		"utf8",
	);
}

export async function completeManifest(
	context: ReportingContext,
	status: "complete" | "incomplete",
	verdict?: RunManifest["verdict"],
): Promise<void> {
	const directory = resolve(context.outputDir, context.runId);
	const events = resolve(directory, "events");
	let producerFiles: string[] = [];
	let failureFiles: string[] = [];
	try {
		const entries = await readdir(events, { withFileTypes: true });
		producerFiles = entries
			.filter(
				(entry) =>
					entry.isFile() &&
					entry.name.startsWith("producer-") &&
					entry.name.endsWith(".ndjson"),
			)
			.map((entry) => entry.name);
		failureFiles = entries
			.filter(
				(entry) =>
					entry.isFile() &&
					entry.name.startsWith("producer-") &&
					entry.name.endsWith(".failure.json"),
			)
			.map((entry) => entry.name);
	} catch {
		status = "incomplete";
	}
	try {
		const fallbackFiles = (await readdir(directory, { withFileTypes: true }))
			.filter(
				(entry) =>
					entry.isFile() &&
					entry.name.startsWith("producer-") &&
					entry.name.endsWith(".failure.json"),
			)
			.map((entry) => entry.name);
		failureFiles = [...new Set([...failureFiles, ...fallbackFiles])];
	} catch {
		status = "incomplete";
	}
	if (failureFiles.length > 0) status = "incomplete";
	try {
		await writeFile(
			resolve(directory, "manifest.json"),
			JSON.stringify({
				v: 1,
				runId: context.runId,
				status,
				...(verdict && { verdict }),
				producerFiles,
				failureFiles,
			} satisfies RunManifest),
			"utf8",
		);
	} catch (error) {
		console.error(
			"Testmints reporting could not finalize its artifacts.",
			error,
		);
	}
}

export async function readManifest(directory: string): Promise<RunManifest> {
	return JSON.parse(
		await readFile(resolve(directory, "manifest.json"), "utf8"),
	) as RunManifest;
}

function serializedDetail(value: unknown): string {
	try {
		const serialized = JSON.stringify(value);
		if (typeof serialized === "string") return serialized;
	} catch {
		// Fall through to string conversion for circular or unserializable values.
	}
	return String(value);
}

function runnerError(error: unknown): { name: string; message: string } {
	if (error instanceof Error)
		return { name: error.name, message: error.message };
	if (error !== null && typeof error === "object") {
		const candidate = error as { name?: unknown; message?: unknown };
		return {
			name: typeof candidate.name === "string" ? candidate.name : "Error",
			message:
				typeof candidate.message === "string"
					? candidate.message
					: serializedDetail(error),
		};
	}
	return { name: "Error", message: String(error) };
}

export async function appendRunnerResult(
	context: ReportingContext,
	result: Omit<
		RunnerResultEvent,
		"v" | "kind" | "runId" | "timestamp" | "error"
	> & { error?: unknown },
): Promise<void> {
	const file = resolve(
		context.outputDir,
		context.runId,
		"events",
		"runner.ndjson",
	);
	await mkdir(resolve(file, ".."), { recursive: true });
	await appendFile(
		file,
		`${JSON.stringify({
			v: 1,
			kind: "runner.result",
			runId: context.runId,
			testId: result.testId,
			...(result.attemptId && { attemptId: result.attemptId }),
			title: result.title,
			status: result.status,
			timestamp: new Date().toISOString(),
			...(result.error === undefined
				? {}
				: { error: runnerError(result.error) }),
		} satisfies RunnerResultEvent)}\n`,
		"utf8",
	);
}
