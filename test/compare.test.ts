import { afterAll, expect, test, vi } from "vitest";
import { createMint } from "../src/vitest.js";
import {
	compileComparison,
	interruptDuringFirstTest,
	recordRepeatedRuns,
	recordRuns,
	titled,
} from "./comparison.js";
import type { SuiteTest } from "./fixtures/board-suite.case.js";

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
			const trend = { title: "draws a trend", setupMs: 1000, verifyMs: 70 };
			const status = {
				title: "refreshes the build status",
				setupMs: 800,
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
	"a test that was retried, failed, skipped or run without mint is listed instead of ranked",
	mint({
		setup: async ({ compare }, { scope }) => {
			const changed: (SuiteTest & { outcome: string })[] = [
				{
					title: "loads the build status",
					behavior: "passes on retry",
					outcome: "retried",
				},
				{
					title: "names the build owner",
					behavior: "fails",
					outcome: "failed",
				},
				{
					title: "exports the history",
					behavior: "is skipped",
					outcome: "skipped",
				},
				{
					title: "links to the board",
					behavior: "runs without mint",
					outcome: "passed without timings",
				},
			];
			const runs = await recordRuns(scope, {
				before: changed.map(({ title }) => title),
				after: changed,
			});
			return { compare, runs, changed };
		},
		exercise: ({ compare, runs }) => compare(runs),
		verify: ({ workload, ranking }, { changed }) => {
			const listed = changed.map(({ title, outcome }) => ({
				title: titled(title),
				reason: "needs exactly one attempt, passing and timed, in every run",
				before: ["passed"],
				after: [outcome],
			}));
			expect(ranking).toEqual([]);
			expect(workload.notCompared).toEqual(expect.arrayContaining(listed));
			expect(workload.notCompared).toHaveLength(changed.length);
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
	"a test that had no setup cost shows how many milliseconds were added",
	mint({
		setup: async ({ compare }, { scope }) => {
			const addedMs = 40;
			const trend = { title: "draws a trend", setupMs: 0, verifyMs: 70 };
			const runs = await recordRuns(scope, {
				before: [trend],
				after: [{ ...trend, setupMs: addedMs }],
			});
			return { compare, runs, addedMs };
		},
		exercise: ({ compare, runs }) => compare(runs),
		verify: ({ ranking }, { addedMs }) => {
			expect(ranking).toMatchObject([
				{
					setup: {
						before: { medianMs: 0 },
						after: { medianMs: addedMs },
						deltaMs: addedMs,
					},
				},
			]);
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
	"an interrupted run leaves its missing test unknown instead of calling it removed",
	mint({
		setup: async ({ compare }, { scope }) => {
			const interrupted = "draws a trend";
			const neverStarted = "refreshes the build status";
			const runs = await recordRuns(scope, {
				before: [interrupted, neverStarted],
				after: [interrupted, neverStarted],
			});
			await interruptDuringFirstTest(runs.after);
			return { compare, runs, interrupted, neverStarted };
		},
		exercise: ({ compare, runs }) => compare(runs),
		verify: ({ workload }, { interrupted, neverStarted }) => {
			expect(workload.incompleteRuns).toMatchObject([
				{ diagnostics: [expect.stringContaining("Incomplete attempt")] },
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
	"a test missing from only some of the repeated runs is listed and left out of the summed work",
	mint({
		setup: async ({ compare }, { scope }) => {
			const always = { title: "draws a trend", setupMs: 100, verifyMs: 70 };
			const sometimes = { title: "exports a file", setupMs: 500, verifyMs: 5 };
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
