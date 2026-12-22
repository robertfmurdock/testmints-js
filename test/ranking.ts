import { execFile } from "node:child_process";
import { copyFile, writeFile } from "node:fs/promises";
import { resolve } from "node:path";
import { promisify } from "node:util";
import type { ResourceScope } from "../src/index.js";
import { readManifest } from "../src/reporting.js";
import { producerEvents } from "./saved-runs.js";
import { temporaryDirectory } from "./temporary-directory.js";

const exec = promisify(execFile);

interface Timing {
	title: string;
	setupMs: number;
	verifyMs: number;
}

// Change only measured times. The adapters supply the identities, skips and outcomes.
export async function setTimings(directory: string, timings: Timing[]) {
	const { producerFiles } = await readManifest(directory);
	const pending = new Set(timings);
	for (const file of producerFiles) {
		const path = resolve(directory, "events", file);
		const events = await producerEvents(path);
		for (const event of events) {
			if (event.kind !== "phase.end" || event.status !== "passed") continue;
			const timing = timings.find((t) => event.title.endsWith(t.title));
			if (!timing) throw new Error(`Unexpected scenario: ${event.title}`);
			if (event.phase === "verify") pending.delete(timing);
			const durations = {
				setup: timing.setupMs,
				exercise: 1,
				verify: timing.verifyMs,
				teardown: 1,
			};
			event.durationMs = durations[event.phase];
		}
		const lines = events.map((event) => JSON.stringify(event));
		await writeFile(path, `${lines.join("\n")}\n`);
	}
	for (const timing of pending)
		throw new Error(`No successful verification for ${timing.title}`);
}

export async function compileRankingExample(scope: ResourceScope) {
	const staging = await temporaryDirectory(scope, "package staging");
	const consumer = await temporaryDirectory(scope, "standalone consumer");
	const tsc = resolve("node_modules/.bin/tsc");
	await exec(tsc, [
		"-p",
		"tsconfig.build.json",
		"--outDir",
		resolve(staging, "dist"),
	]);
	await copyFile("package.json", resolve(staging, "package.json"));
	const env = { ...process.env, npm_config_cache: resolve(staging, "cache") };
	const { stdout } = await exec(
		"npm",
		["pack", "--silent", "--ignore-scripts"],
		{ cwd: staging, env },
	);
	await exec(
		"npm",
		[
			"install",
			"--offline",
			"--ignore-scripts",
			"--legacy-peer-deps",
			"--no-audit",
			"--no-fund",
			resolve(staging, stdout.trim()),
		],
		{ cwd: consumer, env },
	);
	await copyFile("examples/rank.mts", resolve(consumer, "rank.mts"));
	await exec(
		tsc,
		[
			"--strict",
			"--module",
			"nodenext",
			"--types",
			"node",
			"--typeRoots",
			resolve("node_modules/@types"),
			"rank.mts",
		],
		{ cwd: consumer },
	);
	const script = resolve(consumer, "rank.mjs");
	return async function rank(directory: string): Promise<unknown> {
		const { stdout } = await exec(process.execPath, [script, directory]);
		return JSON.parse(stdout);
	};
}
