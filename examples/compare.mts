import { parseArgs } from "node:util";
import {
	type RunAttempt,
	readRun,
	type SavedRun,
} from "@continuous-excellence/testmints-js/node";

type Outcome = RunAttempt["status"] | "retried" | "passed without timings";
type Presence =
	Outcome | "absent" | "unknown" | "several tests" | "cannot match file";
type Phase = RunAttempt["phases"][number];

interface RecordedTest {
	title: string;
	outcome: Outcome;
	phases: Phase[];
}

interface RecordedRun {
	saved: SavedRun;
	tests: RecordedTest[];
}

const { values } = parseArgs({
	options: {
		before: { type: "string", multiple: true },
		after: { type: "string", multiple: true },
	},
});
if (!values.before || !values.after)
	throw new Error("Supply --before and --after run directories");

const savedBefore = await Promise.all(values.before.map(readRun));
const savedAfter = await Promise.all(values.after.map(readRun));
const allAttempts = [...savedBefore, ...savedAfter].flatMap((r) => r.attempts);
const before = savedBefore.map(recordedRun);
const after = savedAfter.map(recordedRun);
const runs = [...before, ...after];

const workload = compareWorkload();
const ranking = workload.compared
	.map(comparePhases)
	.sort((a, b) => a.setup.deltaMs - b.setup.deltaMs);
const { incompleteRuns, added, removed, notCompared } = workload;
const report = {
	workload: { incompleteRuns, added, removed, notCompared },
	ranking,
	summedWork: change(before.map(summedWork), after.map(summedWork)),
	// Phase timings leave out runner startup, hooks and overlap between tests.
	elapsed: "unknown",
};
console.log(JSON.stringify(report, null, 2));

// Read each test once, however many attempts and results it left behind.

function recordedRun(saved: SavedRun): RecordedRun {
	const titles = new Map<string, string>();
	for (const { testId, title } of [...saved.attempts, ...saved.testResults])
		if (!titles.has(testId)) titles.set(testId, fullTitle(testId, title));
	const tests = Array.from(titles, ([testId, title]) => ({
		title,
		outcome: outcomeOf(saved, testId),
		phases: saved.attempts.find((a) => a.testId === testId)?.phases ?? [],
	}));
	return { saved, tests };
}

// Known limit: Vitest runner results omit the file. An attempt with the same ID can supply it,
// unless a test was inserted above and changed the ID. Recording the file on runner results
// would remove both this lookup and the "cannot match file" outcome.
function fullTitle(testId: string, title: string) {
	const attempt = allAttempts.find(
		(a) => a.testId === testId && a.title.endsWith(` > ${title}`),
	);
	return attempt?.title ?? title;
}

function outcomeOf(saved: SavedRun, testId: string): Outcome {
	const attempts = saved.attempts.filter((a) => a.testId === testId);
	const results = saved.testResults.filter((r) => r.testId === testId);
	const neverPassed =
		attempts.length > 0 && attempts.every((a) => a.status === "failed");
	if (neverPassed || results.some((r) => r.status === "failed"))
		return "failed";
	if (attempts.length > 1) return "retried";
	const [recorded] = [...attempts, ...results];
	if (recorded?.status !== "passed") return recorded?.status ?? "incomplete";
	const timedPhases = attempts[0]?.phases.filter((p) => p.status === "passed");
	return timedPhases?.length === 4 ? "passed" : "passed without timings";
}

// Decide which tests did the same job in every run.

function compareWorkload() {
	const added: string[] = [];
	const removed: string[] = [];
	const notCompared: object[] = [];
	const compared: string[] = [];
	for (const title of new Set(runs.flatMap((r) => r.tests.map(titleOf)))) {
		const outcomes = {
			before: before.map((run) => presenceIn(run, title)),
			after: after.map((run) => presenceIn(run, title)),
		};
		const reason = reasonNotToCompare(title);
		if (outcomes.before.every(isAbsent)) added.push(title);
		else if (outcomes.after.every(isAbsent)) removed.push(title);
		else if (reason) notCompared.push({ title, reason, ...outcomes });
		else compared.push(title);
	}
	const incompleteRuns = runs
		.filter(({ saved }) => saved.incomplete)
		.map(({ saved }) => ({
			runId: saved.manifest.runId,
			diagnostics: saved.diagnostics,
		}));
	return { incompleteRuns, added, removed, notCompared, compared };
}

function presenceIn(run: RecordedRun, title: string): Presence {
	const [test, ...others] = testsNamed(run, title);
	if (others.length > 0) return "several tests";
	if (test) return test.outcome;
	if (run.saved.incomplete) return "unknown";
	return run.tests.some((other) => mayDifferOnlyByFile(other.title, title))
		? "cannot match file"
		: "absent";
}

function mayDifferOnlyByFile(one: string, other: string) {
	return one.endsWith(` > ${other}`) || other.endsWith(` > ${one}`);
}

function reasonNotToCompare(title: string) {
	const presences = runs.map((run) => presenceIn(run, title));
	if (presences.includes("several tests"))
		return "several tests share this title";
	if (presences.some((presence) => presence !== "passed"))
		return "needs exactly one attempt, passing and timed, in every run";
	return undefined;
}

function isAbsent(presence: Presence) {
	return presence === "absent";
}

function titleOf(test: RecordedTest) {
	return test.title;
}

// Known limit: titles omit the Vitest project, so runs of different projects can match.
// Recording the project would remove it.
function testsNamed(run: RecordedRun, title: string) {
	return run.tests.filter((test) => test.title === title);
}

// Measure the tests that can be compared.

function comparePhases(title: string) {
	const changeIn = (measure: Phase["phase"] | "total") => {
		const samples = (side: RecordedRun[]) =>
			side
				.flatMap((run) => testsNamed(run, title))
				.map((test) => durationMs(test, measure));
		return change(samples(before), samples(after));
	};
	return {
		title,
		setup: changeIn("setup"),
		exercise: changeIn("exercise"),
		verify: changeIn("verify"),
		teardown: changeIn("teardown"),
		total: changeIn("total"),
	};
}

function summedWork(run: RecordedRun) {
	return sum(
		run.tests
			.filter((test) => workload.compared.includes(test.title))
			.map((test) => durationMs(test, "total")),
	);
}

function durationMs(test: RecordedTest, measure: Phase["phase"] | "total") {
	return sum(
		test.phases
			.filter(({ phase }) => measure === "total" || measure === phase)
			.map((phase) => phase.durationMs),
	);
}

function change(beforeSamples: number[], afterSamples: number[]) {
	const before = summarize(beforeSamples);
	const after = summarize(afterSamples);
	return { before, after, deltaMs: after.medianMs - before.medianMs };
}

function summarize(samples: number[]) {
	const sorted = samples.toSorted((a, b) => a - b);
	// An even number of samples has two in the middle. Average them.
	const lower = Math.floor((sorted.length - 1) / 2);
	const upper = Math.floor(sorted.length / 2);
	const middle = sorted.slice(lower, upper + 1);
	return {
		medianMs: sum(middle) / middle.length,
		minMs: Math.min(...samples),
		maxMs: Math.max(...samples),
	};
}

function sum(durations: number[]) {
	return durations.reduce((total, ms) => total + ms, 0);
}
