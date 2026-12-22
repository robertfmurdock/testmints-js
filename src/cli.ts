#!/usr/bin/env node

import { readFile, realpath } from "node:fs/promises";
import { resolve } from "node:path";
import { pathToFileURL } from "node:url";

import type { TestmintEvent } from "./core.js";
import {
	type RunManifest,
	type RunnerResultEvent,
	readManifest,
} from "./reporting.js";

function usage(): never {
	console.error("Usage: testmints inspect <artifact-dir>");
	process.exit(2);
}

function duration(durationMs: number): string {
	return `${Math.round(durationMs)} ms`;
}

type RecordEvent = TestmintEvent | RunnerResultEvent;

async function readEvents(directory: string, files: readonly string[]) {
	const events: RecordEvent[] = [];
	let incomplete = false;
	for (const file of ["runner.ndjson", ...files]) {
		let text: string;
		try {
			text = await readFile(resolve(directory, "events", file), "utf8");
		} catch (error) {
			console.error(`Cannot read ${file}: ${String(error)}`);
			incomplete = true;
			continue;
		}
		for (const [index, line] of text.split("\n").entries()) {
			if (!line) continue;
			try {
				const event: RecordEvent = JSON.parse(line);
				if (event.v !== 1)
					throw new Error(`Unsupported event version ${event.v}`);
				if (
					typeof event.testId !== "string" ||
					typeof event.title !== "string" ||
					(event.kind !== "runner.result" &&
						typeof event.attemptId !== "string") ||
					(event.kind === "phase.end" &&
						(typeof event.phase !== "string" ||
							!Number.isFinite(event.durationMs)))
				)
					throw new Error("Invalid event");
				events.push(event);
			} catch (error) {
				console.error(`${file}:${index + 1}: ${String(error)}`);
				incomplete = true;
			}
		}
	}
	return { events, incomplete };
}

interface Attempt {
	events: TestmintEvent[];
	results: RunnerResultEvent[];
}

function printRunner(result: RunnerResultEvent) {
	const detail = result.error ? ` — ${result.error.message}` : "";
	console.log(`  runner              ${result.status}${detail}`);
}

export async function inspect(directory: string): Promise<number> {
	let manifest: RunManifest;
	try {
		manifest = await readManifest(directory);
		if (manifest.v !== 1)
			throw new Error(`Unsupported manifest version ${manifest.v}`);
		if (!Array.isArray(manifest.producerFiles))
			throw new Error("Missing producer files");
	} catch (error) {
		console.error(`Cannot read Testmints manifest: ${String(error)}`);
		return 1;
	}
	const { events, incomplete: malformed } = await readEvents(
		directory,
		manifest.producerFiles,
	);
	const attempts = new Map<string, Attempt>();
	const testResults: RunnerResultEvent[] = [];
	for (const event of events) {
		if (event.kind === "runner.result" && event.attemptId === undefined) {
			testResults.push(event);
			continue;
		}
		const key = JSON.stringify([event.testId, event.attemptId]);
		let attempt = attempts.get(key);
		if (!attempt) {
			attempt = { events: [], results: [] };
			attempts.set(key, attempt);
		}
		if (event.kind === "runner.result") attempt.results.push(event);
		else attempt.events.push(event);
	}
	let failed = false;
	let interrupted = false;
	for (const { events: attempt, results } of attempts.values()) {
		attempt.sort((left, right) => left.seq - right.seq);
		const identity = attempt[0] ?? results[0];
		if (!identity) continue;
		const started = attempt.find((event) => event.kind === "attempt.start");
		const ended = attempt.find((event) => event.kind === "attempt.end");
		const unfinished = attempt.length > 0 && (!started || !ended);
		interrupted ||= unfinished;
		const attemptFailed =
			ended?.status === "failed" ||
			results.some((result) => result.status === "failed");
		failed ||= attemptFailed;
		const status = unfinished
			? "INCOMPLETE"
			: attemptFailed
				? "FAILED"
				: (ended?.status ?? results[0]?.status);
		console.log(
			`${identity.title} — ${status} [attempt ${identity.attemptId}] [test ${identity.testId}]`,
		);
		for (const phase of attempt.filter((event) => event.kind === "phase.end")) {
			const detail =
				phase.status === "failed"
					? ` — ${phase.error?.message ?? "failed"}`
					: phase.status === "skipped"
						? ` — ${phase.reason ?? "skipped"}`
						: "";
			console.log(
				`  ${phase.phase.padEnd(10)} ${duration(phase.durationMs).padStart(7)}  ${phase.status}${detail}`,
			);
		}
		for (const result of results) printRunner(result);
	}
	for (const result of testResults) {
		failed ||= result.status === "failed";
		console.log(`${result.title} — ${result.status} [test ${result.testId}]`);
		printRunner(result);
	}
	if (manifest.verdict) {
		console.log(`Runner verdict: ${manifest.verdict}`);
		failed = manifest.verdict !== "passed";
	}
	const incomplete =
		malformed ||
		interrupted ||
		manifest.status !== "complete" ||
		(manifest.failureFiles?.length ?? 0) > 0;
	if (incomplete) console.error("Testmints artifacts are incomplete.");
	return failed || incomplete ? 1 : 0;
}

const invokedPath = process.argv[1];
if (
	invokedPath !== undefined &&
	import.meta.url === pathToFileURL(await realpath(invokedPath)).href
) {
	if (process.argv[2] !== "inspect" || process.argv[3] === undefined) usage();
	process.exitCode = await inspect(resolve(process.argv[3]));
}
