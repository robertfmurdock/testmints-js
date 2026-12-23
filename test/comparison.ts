import { readFile, writeFile } from "node:fs/promises";
import { resolve } from "node:path";
import { expect } from "vitest";
import type { ResourceScope } from "../src/index.js";
import { readManifest } from "../src/reporting.js";
import { compileExample, setTimings, type Timing } from "./example-scripts.js";
import type { SuiteTest } from "./fixtures/board-suite.case.js";
import { producerEvents, recordSuite } from "./saved-runs.js";

interface Summary {
	medianMs: number;
	minMs: number;
	maxMs: number;
}

interface Change {
	before: Summary;
	after: Summary;
	deltaMs: number;
}

interface Comparison {
	workload: {
		incompleteRuns: { runId: string; diagnostics: string[] }[];
		added: string[];
		removed: string[];
		notCompared: {
			title: string;
			reason: string;
			before: string[];
			after: string[];
		}[];
	};
	ranking: {
		title: string;
		setup: Change;
		exercise: Change;
		verify: Change;
		teardown: Change;
		total: Change;
	}[];
	summedWork: Change;
	elapsed: string;
}

interface Sides<Run> {
	before: Run;
	after: Run;
}

/** A title alone passes. Give durations when the example depends on them. */
type PlannedTest = string | SuiteTest | Timing;

export async function compileComparison(scope: ResourceScope) {
	const compareScript = await compileExample<Comparison>(scope, "compare");
	const compare = ({ before, after }: Sides<string | string[]>) =>
		compareScript(
			...[before].flat().flatMap((run) => ["--before", run]),
			...[after].flat().flatMap((run) => ["--after", run]),
		);
	return { compareScript, compare };
}

/** Record one run on each side, with the tests in the order given. */
export async function recordRuns(
	scope: ResourceScope,
	plans: Sides<PlannedTest[]>,
): Promise<Sides<string>> {
	const [before, after] = await Promise.all([
		recordRun(scope, plans.before),
		recordRun(scope, plans.after),
	]);
	return { before, after };
}

/** Record several runs on each side. */
export async function recordRepeatedRuns(
	scope: ResourceScope,
	plans: Sides<PlannedTest[][]>,
): Promise<Sides<string[]>> {
	const record = (tests: PlannedTest[]) => recordRun(scope, tests);
	const [before, after] = await Promise.all([
		Promise.all(plans.before.map(record)),
		Promise.all(plans.after.map(record)),
	]);
	return { before, after };
}

async function recordRun(scope: ResourceScope, tests: PlannedTest[]) {
	const suite = tests.map((test): SuiteTest => {
		if (typeof test === "string") return { title: test, behavior: "passes" };
		if ("behavior" in test) return test;
		return { title: test.title, behavior: "passes" };
	});
	const fails = suite.some((test) => test.behavior === "fails");
	const directory = await recordSuite(
		scope,
		fails ? "failed" : "passed",
		suite,
	);
	const timings = tests.flatMap((test, position) =>
		typeof test === "object" && "setupMs" in test
			? [{ ...test, position }]
			: [],
	);
	if (timings.length > 0) await setTimings(directory, timings);
	return directory;
}

/** Leave the recording as it was when its first test began verifying. */
export async function interruptDuringFirstTest(directory: string) {
	const manifest = await readManifest(directory);
	const [file, ...others] = manifest.producerFiles;
	if (!file || others.length > 0) throw new Error("Expected one producer");
	const producer = resolve(directory, "events", file);
	const lines = (await readFile(producer, "utf8")).split("\n");
	const verifying = (await producerEvents(producer)).findIndex(
		(event) => event.kind === "phase.start" && event.phase === "verify",
	);
	await writeFile(producer, `${lines.slice(0, verifying + 1).join("\n")}\n`);
	await writeFile(resolve(directory, "events", "runner.ndjson"), "");
	await writeFile(
		resolve(directory, "manifest.json"),
		JSON.stringify({ ...manifest, status: "running", verdict: undefined }),
	);
}

/** Vitest puts the file before each title. */
export function titled(title: string) {
	return expect.stringMatching(new RegExp(`\\.case\\.ts > ${title}$`));
}
