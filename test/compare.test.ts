import { basename } from "node:path";
import { afterAll, expect, test, vi } from "vitest";
import { createMint } from "../src/vitest.js";
import {
	compileComparison,
	damageFirstVerification,
	interruptDuringFirstTest,
	recordRepeatedRuns,
	recordRuns,
	titled,
} from "./comparison.js";
import { recordPlaywrightRun } from "./saved-runs.js";

// Compiles examples/compare.mts once and runs it from the command line.
const mint = createMint(
	{ shared: ({ scope }) => compileComparison(scope) },
	afterAll,
);

// Setup records real Vitest runs.
vi.setConfig({ testTimeout: 15_000 });

test(
	"tests are ranked by setup saved, and each test's total shows when time only moved to another phase",
	mint({
		setup: async ({ compareScript }, { scope }) => {
			const removedMs = 600;
			const movedMs = 700;
			// Trend loses the larger share of its setup. Status loses more time, so it ranks first.
			const trend = { title: "draws a trend", setupMs: 1000, verifyMs: 70 };
			const status = {
				title: "refreshes the build status",
				setupMs: 2000,
				exerciseMs: 20,
				verifyMs: 5,
			};
			const runs = await recordRuns(scope, {
				before: [trend, status],
				after: [
					{ ...trend, setupMs: trend.setupMs - removedMs },
					{
						...status,
						setupMs: status.setupMs - movedMs,
						exerciseMs: status.exerciseMs + movedMs,
					},
				],
			});
			return { compareScript, runs, trend, status, removedMs, movedMs };
		},
		exercise: ({ compareScript, runs }) =>
			compareScript("--before", runs.before, "--after", runs.after),
		verify: (
			{ ranking, summedWork },
			{ trend, status, removedMs, movedMs },
		) => {
			expect(ranking).toMatchObject([
				{
					title: titled(status.title),
					setup: { deltaMs: -movedMs },
					exercise: { deltaMs: movedMs },
					total: { deltaMs: 0 },
				},
				{
					title: titled(trend.title),
					setup: { deltaMs: -removedMs },
					exercise: { deltaMs: 0 },
					total: { deltaMs: -removedMs },
				},
			]);
			expect(summedWork.deltaMs).toBe(-removedMs);
		},
	}),
);

test(
	"every phase is reported and counted in the total, even one that cost nothing before",
	mint({
		setup: async ({ compare }, { scope }) => {
			const title = "exports a file";
			const runs = await recordRuns(scope, {
				before: [
					{ title, setupMs: 100, exerciseMs: 20, verifyMs: 5, teardownMs: 0 },
				],
				after: [
					{ title, setupMs: 60, exerciseMs: 25, verifyMs: 8, teardownMs: 40 },
				],
			});
			return { compare, runs };
		},
		exercise: ({ compare, runs }) => compare(runs),
		verify: ({ ranking }) => {
			expect(ranking).toMatchObject([
				{
					setup: { deltaMs: -40 },
					exercise: { deltaMs: 5 },
					verify: { deltaMs: 3 },
					teardown: { before: { medianMs: 0 }, deltaMs: 40 },
					total: { deltaMs: -40 + 5 + 3 + 40 },
				},
			]);
		},
	}),
);

test(
	"repeated runs show a median and range, so one slow run does not decide the result",
	mint({
		setup: async ({ compare }, { scope }) => {
			const typicalMs = 1750;
			const slowMs = 2900;
			const fastMs = 1700;
			const run = (setupMs: number) => [
				{ title: "draws a trend", setupMs, verifyMs: 70 },
			];
			const runs = await recordRepeatedRuns(scope, {
				before: [run(typicalMs), run(slowMs), run(fastMs)],
				after: [run(400), run(500)],
			});
			return { compare, runs, typicalMs, slowMs, fastMs };
		},
		exercise: ({ compare, runs }) => compare(runs),
		verify: ({ ranking }, { typicalMs, slowMs, fastMs }) => {
			expect(ranking).toMatchObject([
				{
					setup: {
						before: { medianMs: typicalMs, minMs: fastMs, maxMs: slowMs },
						// With two runs, the median is halfway between them.
						after: { medianMs: 450, minMs: 400, maxMs: 500 },
						deltaMs: 450 - typicalMs,
					},
				},
			]);
		},
	}),
);

test(
	"added and removed tests are listed separately, so they do not hide a saving in a test that stayed",
	mint({
		setup: async ({ compare }, { scope }) => {
			const savedMs = 20;
			const trend = { title: "draws a trend", setupMs: 100, verifyMs: 70 };
			const cheap = { title: "prints the board", setupMs: 300, verifyMs: 5 };
			const costly = { title: "shares the board", setupMs: 500, verifyMs: 5 };
			const runs = await recordRuns(scope, {
				before: [trend, cheap],
				after: [{ ...trend, setupMs: trend.setupMs - savedMs }, costly],
			});
			return { compare, runs, trend, cheap, costly, savedMs };
		},
		exercise: ({ compare, runs }) => compare(runs),
		verify: (
			{ workload, ranking, summedWork },
			{ trend, cheap, costly, savedMs },
		) => {
			expect(workload.added).toEqual([titled(costly.title)]);
			expect(workload.removed).toEqual([titled(cheap.title)]);
			expect(ranking).toMatchObject([
				{ title: titled(trend.title), setup: { deltaMs: -savedMs } },
			]);
			expect(summedWork.deltaMs).toBe(-savedMs);
		},
	}),
);

test(
	"inserting a test above another one does not stop it from being compared",
	mint({
		setup: async ({ compare }, { scope }) => {
			const savedMs = 20;
			const trend = { title: "draws a trend", setupMs: 100, verifyMs: 70 };
			const inserted = { title: "shows a count", setupMs: 500, verifyMs: 5 };
			const runs = await recordRuns(scope, {
				before: [trend],
				after: [inserted, { ...trend, setupMs: trend.setupMs - savedMs }],
			});
			return { compare, runs, trend, inserted, savedMs };
		},
		exercise: ({ compare, runs }) => compare(runs),
		verify: ({ workload, ranking }, { trend, inserted, savedMs }) => {
			expect(workload.added).toEqual([titled(inserted.title)]);
			expect(ranking).toMatchObject([
				{ title: titled(trend.title), setup: { deltaMs: -savedMs } },
			]);
		},
	}),
);

test(
	"skipping a test and inserting another above it does not make the skipped one look removed",
	mint({
		setup: async ({ compare }, { scope }) => {
			const skipped = "exports the history";
			const inserted = "shows a count";
			const runs = await recordRuns(scope, {
				before: [skipped],
				after: [inserted, { title: skipped, behavior: "is skipped" }],
			});
			return { compare, runs, skipped, inserted };
		},
		exercise: ({ compare, runs }) => compare(runs),
		verify: ({ workload }, { skipped, inserted }) => {
			expect(workload.removed).toEqual([]);
			expect(workload.added).toEqual([titled(inserted)]);
			expect(workload.notCompared).toMatchObject([
				{ title: titled(skipped), before: ["passed"], after: ["skipped"] },
			]);
		},
	}),
);

test(
	"a test that now fails or is skipped is listed instead of ranked as a saving",
	mint({
		setup: async ({ compare }, { scope }) => {
			const broken = "names the build owner";
			const disabled = "exports the history";
			const runs = await recordRuns(scope, {
				before: [broken, disabled],
				after: [
					{ title: broken, behavior: "fails every attempt" },
					{ title: disabled, behavior: "is skipped" },
				],
			});
			return { compare, runs, broken, disabled };
		},
		exercise: ({ compare, runs }) => compare(runs),
		verify: ({ workload, ranking }, { broken, disabled }) => {
			expect(ranking).toEqual([]);
			expect(workload.notCompared).toMatchObject([
				{ title: titled(broken), before: ["passed"], after: ["failed"] },
				{ title: titled(disabled), before: ["passed"], after: ["skipped"] },
			]);
		},
	}),
);

test(
	"a test that needed a retry or had no timings before is listed, because no clean run shows its old cost",
	mint({
		setup: async ({ compare }, { scope }) => {
			const unreliable = "loads the build status";
			const untimed = "links to the board";
			const runs = await recordRuns(scope, {
				before: [
					{ title: unreliable, behavior: "passes on retry" },
					{ title: untimed, behavior: "runs without mint" },
				],
				after: [unreliable, untimed],
			});
			return { compare, runs, unreliable, untimed };
		},
		exercise: ({ compare, runs }) => compare(runs),
		verify: ({ workload, ranking }, { unreliable, untimed }) => {
			expect(ranking).toEqual([]);
			expect(workload.notCompared).toMatchObject([
				{
					title: titled(unreliable),
					reason: "needs exactly one attempt, passing and timed, in every run",
					before: ["retried"],
					after: ["passed"],
				},
				{
					title: titled(untimed),
					before: ["passed without timings"],
					after: ["passed"],
				},
			]);
		},
	}),
);

test(
	"a Playwright test that never passes is failed, while one that recovers is retried",
	mint({
		setup: async ({ compare }, { scope }) => {
			const clean = "exports an invoice";
			const recovers = "invoice cleanup > verifies the invoice";
			const neverPasses = "adds a late fee";
			const run = await recordPlaywrightRun(
				scope,
				"failed",
				"exports an invoice|invoice cleanup|adds a late fee",
			);
			// The outcomes are the subject, so one run can stand on both sides.
			const runs = { before: run, after: run };
			return { compare, runs, clean, recovers, neverPasses };
		},
		exercise: ({ compare, runs }) => compare(runs),
		verify: ({ workload, ranking }, { clean, recovers, neverPasses }) => {
			expect(ranking).toMatchObject([{ title: titled(clean) }]);
			expect(workload.notCompared).toEqual(
				expect.arrayContaining([
					expect.objectContaining({
						title: titled(recovers),
						after: ["retried"],
					}),
					expect.objectContaining({
						title: titled(neverPasses),
						after: ["failed"],
					}),
				]),
			);
		},
	}),
);

test(
	"elapsed time is left unknown, because summed work can rise while overlapping tests finish sooner",
	mint({
		setup: async ({ compare }, { scope }) => {
			const testMs = 100;
			const slowerMs = 50;
			const exerciseMs = 10;
			const verifyMs = 10;
			const between = (startsAtMs: number, endsAtMs: number) => ({
				startsAtMs,
				setupMs: endsAtMs - startsAtMs - exerciseMs - verifyMs,
				exerciseMs,
				verifyMs,
			});
			const trend = "draws a trend";
			const status = "refreshes the build status";
			// Finishes after 200 ms.
			const oneAfterAnother = [
				{ title: trend, ...between(0, testMs) },
				{ title: status, ...between(testMs, 2 * testMs) },
			];
			// Finishes after 150 ms, though each test got slower.
			const sideBySide = [
				{ title: trend, ...between(0, testMs + slowerMs) },
				{ title: status, ...between(0, testMs + slowerMs) },
			];
			const runs = await recordRuns(scope, {
				before: oneAfterAnother,
				after: sideBySide,
			});
			return { compare, runs, slowerMs };
		},
		exercise: ({ compare, runs }) => compare(runs),
		verify: ({ ranking, summedWork, elapsed }, { slowerMs }) => {
			expect(ranking).toMatchObject([
				{ total: { deltaMs: slowerMs } },
				{ total: { deltaMs: slowerMs } },
			]);
			expect(summedWork.deltaMs).toBe(2 * slowerMs);
			expect(elapsed).toBe("unknown");
		},
	}),
);

test(
	"tests that share a title are listed instead of compared, because nothing shows which is which",
	mint({
		setup: async ({ compare }, { scope }) => {
			const title = "renders a panel";
			const quick = { title, setupMs: 10, verifyMs: 5 };
			const slow = { title, setupMs: 500, verifyMs: 5 };
			// Only the order changes. Neither test got faster.
			const runs = await recordRuns(scope, {
				before: [slow, quick],
				after: [quick, slow],
			});
			return { compare, runs, title };
		},
		exercise: ({ compare, runs }) => compare(runs),
		verify: ({ workload, ranking }, { title }) => {
			expect(ranking).toEqual([]);
			expect(workload.notCompared).toMatchObject([
				{ title: titled(title), reason: "several tests share this title" },
			]);
		},
	}),
);

test(
	"after an interruption, the unfinished test is incomplete and one that never started is unknown, not removed",
	mint({
		setup: async ({ compare }, { scope }) => {
			const interrupted = "draws a trend";
			const neverStarted = "refreshes the build status";
			const runs = await recordRuns(scope, {
				before: [interrupted, neverStarted],
				after: [interrupted, neverStarted],
			});
			// The run stops while the first test is checking its result.
			await interruptDuringFirstTest(runs.after);
			return { compare, runs, interrupted, neverStarted };
		},
		exercise: ({ compare, runs }) => compare(runs),
		verify: ({ workload }, { runs, interrupted, neverStarted }) => {
			expect(workload.incompleteRuns).toMatchObject([
				{
					runId: basename(runs.after),
					diagnostics: [expect.stringContaining("Incomplete attempt")],
				},
			]);
			expect(workload.removed).toEqual([]);
			const outcomeAfter = (title: string, outcome: string) =>
				expect.objectContaining({ title: titled(title), after: [outcome] });
			expect(workload.notCompared).toEqual(
				expect.arrayContaining([
					outcomeAfter(interrupted, "incomplete"),
					outcomeAfter(neverStarted, "unknown"),
				]),
			);
		},
	}),
);

test(
	"a phase lost from a damaged recording is not counted as taking no time",
	mint({
		setup: async ({ compare }, { scope }) => {
			const damaged = "draws a trend";
			const runs = await recordRuns(scope, {
				before: [damaged],
				after: [damaged],
			});
			await damageFirstVerification(runs.before);
			return { compare, runs, damaged };
		},
		exercise: ({ compare, runs }) => compare(runs),
		verify: ({ workload, ranking }, { runs, damaged }) => {
			expect(ranking).toEqual([]);
			expect(workload.notCompared).toMatchObject([
				{ title: titled(damaged), before: ["passed without timings"] },
			]);
			expect(workload.incompleteRuns).toMatchObject([
				{ runId: basename(runs.before) },
			]);
		},
	}),
);

test(
	"a test missing from only some of the repeated runs is listed and left out of the summed work",
	mint({
		setup: async ({ compare }, { scope }) => {
			const always = { title: "draws a trend", setupMs: 100, verifyMs: 70 };
			const sometimes = { title: "exports a file", setupMs: 500, verifyMs: 5 };
			// It ran in half of the before runs and a third of the after runs.
			// Counting its time would look like a saving.
			const runs = await recordRepeatedRuns(scope, {
				before: [[always, sometimes], [always]],
				after: [[always], [always, sometimes], [always]],
			});
			return { compare, runs, always, sometimes };
		},
		exercise: ({ compare, runs }) => compare(runs),
		verify: ({ workload, ranking, summedWork }, { always, sometimes }) => {
			expect(ranking).toMatchObject([{ title: titled(always.title) }]);
			expect(summedWork.deltaMs).toBe(0);
			expect(workload.added).toEqual([]);
			expect(workload.removed).toEqual([]);
			expect(workload.notCompared).toMatchObject([
				{
					title: titled(sometimes.title),
					before: ["passed", "absent"],
					after: ["absent", "passed", "absent"],
				},
			]);
		},
	}),
);
