import { setImmediate } from "node:timers/promises";
import { afterEach, assert, expect, test, vi } from "vitest";
import { summarizeRecording } from "../src/attempt-recording.js";
import {
	executeDefinition,
	type TestmintEvent,
	validateDefinition,
} from "../src/index.js";
import { mint } from "../src/vitest.js";
import { captureOutcome, failureOf } from "./capture-outcome.js";

function recordingSink() {
	const events: TestmintEvent[] = [];
	return {
		events,
		emit(event: TestmintEvent) {
			events.push(event);
		},
	};
}

function manualClock() {
	let now = Math.ceil(performance.now());
	vi.spyOn(performance, "now").mockImplementation(() => now);
	return {
		advance(ms: number) {
			now += ms;
		},
	};
}

afterEach(() => {
	vi.restoreAllMocks();
});

test(
	"a failed launch costs time but only the deferred log cleanup runs",
	mint({
		setup: () => {
			const clock = manualClock();
			const offline = new Error("offline");
			const logs = ["startup.log"];
			const closeDashboard = vi.fn();
			const scenario = validateDefinition({
				setup: ({ scope }) => {
					scope.defer("remove logs", async () => {
						await setImmediate();
						logs.pop();
						clock.advance(5);
					});
					return scope.using(
						"dashboard",
						() => {
							clock.advance(4);
							throw offline;
						},
						closeDashboard,
					);
				},
				exercise: () => undefined,
				verify: () => undefined,
			});
			return { scenario, offline, logs, closeDashboard, sink: recordingSink() };
		},
		exercise: ({ scenario, sink }) =>
			captureOutcome(() => executeDefinition(scenario, { sink })),
		verify: (outcome, { offline, logs, closeDashboard, sink }) => {
			expect(failureOf(outcome)).toBe(offline);
			expect(closeDashboard).not.toHaveBeenCalled();
			expect(logs).toEqual([]);
			const { resources, incomplete } = summarizeRecording(sink.events);
			expect(incomplete).toBe(false);
			expect(resources).toEqual([
				{
					resourceId: expect.any(Number),
					label: "dashboard",
					acquisition: { status: "failed", durationMs: 4 },
				},
				{
					resourceId: expect.any(Number),
					label: "remove logs",
					release: { status: "passed", durationMs: 5 },
				},
			]);
		},
	}),
);

test(
	"when login fails during dashboard startup, cleanup waits for the server and closes it",
	mint({
		setup: () => {
			const server = { close: vi.fn() };
			const denied = new Error("login denied");
			const login = () => Promise.reject(denied);
			const scenario = validateDefinition({
				setup: ({ scope }) =>
					Promise.all([
						scope.using(
							"dashboard",
							() => setImmediate(server),
							(dashboard) => dashboard.close(),
						),
						login(),
					]),
				exercise: () => undefined,
				verify: () => undefined,
			});
			return { scenario, server, denied, sink: recordingSink() };
		},
		exercise: ({ scenario, sink }) =>
			captureOutcome(() => executeDefinition(scenario, { sink })),
		verify: (outcome, { server, denied, sink }) => {
			expect(failureOf(outcome)).toBe(denied);
			expect(server.close).toHaveBeenCalledOnce();
			expect(summarizeRecording(sink.events).resources).toMatchObject([
				{
					label: "dashboard",
					acquisition: { status: "passed" },
					release: { status: "passed" },
				},
			]);
		},
	}),
);

test(
	"when A and B start in sequence, B closes first and its failure stays with B",
	mint({
		setup: () => {
			const shutdown = new Error("B failed to close");
			const releases: string[] = [];
			function close(server: string) {
				releases.push(server);
				if (server === "B") throw shutdown;
			}
			const scenario = validateDefinition({
				setup: async ({ scope }) => {
					await scope.using("dashboard", () => "A", close);
					await scope.using("dashboard", () => "B", close);
				},
				exercise: () => undefined,
				verify: () => undefined,
			});
			return { scenario, shutdown, releases, sink: recordingSink() };
		},
		exercise: ({ scenario, sink }) =>
			captureOutcome(() => executeDefinition(scenario, { sink })),
		verify: (outcome, { shutdown, releases, sink }) => {
			expect(failureOf(outcome)).toBe(shutdown);
			expect(releases).toEqual(["B", "A"]);
			expect(summarizeRecording(sink.events).resources).toMatchObject([
				{ label: "dashboard", release: { status: "passed" } },
				{ label: "dashboard", release: { status: "failed" } },
			]);
		},
	}),
);

function overlappingDashboards() {
	const clock = manualClock();
	const a = { startupMs: 11, shutdownMs: 7 };
	const b = { startupMs: 2, shutdownMs: 3 };
	const verification = new Error("wrong dashboard");
	const shutdown = new Error("A failed to close");
	const releases: string[] = [];
	let finishA = () => {};
	const pendingA = new Promise<string>((resolve) => {
		finishA = () => resolve("A");
	});

	function startB() {
		clock.advance(b.startupMs);
		return "B";
	}

	function closeA(server: string) {
		releases.push(server);
		clock.advance(a.shutdownMs);
		throw shutdown;
	}

	function closeB(server: string) {
		releases.push(server);
		clock.advance(b.shutdownMs);
	}

	const scenario = validateDefinition({
		setup: async ({ scope }) => {
			const launchingA = scope.using("dashboard", () => pendingA, closeA);
			await scope.using("dashboard", startB, closeB);
			clock.advance(a.startupMs - b.startupMs);
			finishA();
			return launchingA;
		},
		exercise: (server) => server,
		verify: () => {
			throw verification;
		},
	});
	return { scenario, verification, shutdown, releases, a, b };
}

function dashboardCosts({ a, b }: ReturnType<typeof overlappingDashboards>) {
	return [
		{
			label: "dashboard",
			acquisition: { status: "passed", durationMs: a.startupMs },
			release: { status: "failed", durationMs: a.shutdownMs },
		},
		{
			label: "dashboard",
			acquisition: { status: "passed", durationMs: b.startupMs },
			release: { status: "passed", durationMs: b.shutdownMs },
		},
	];
}

function expectFailedAttempt(
	error: unknown,
	attempt: ReturnType<typeof overlappingDashboards>,
) {
	assert.instanceOf(error, AggregateError);
	expect(error.errors).toHaveLength(2);
	expect(error.errors[0]).toBe(attempt.verification);
	expect(error.errors[1]).toBe(attempt.shutdown);
	expect(attempt.releases).toEqual(["A", "B"]);
}

test(
	"when B finishes starting first, A closes first even after verification fails",
	mint({
		setup: () => ({ ...overlappingDashboards(), sink: recordingSink() }),
		exercise: ({ scenario, sink }) =>
			captureOutcome(() => executeDefinition(scenario, { sink })),
		verify: (outcome, attempt) => {
			expectFailedAttempt(failureOf(outcome), attempt);
			const { events } = attempt.sink;
			const { resources, incomplete } = summarizeRecording(events);
			expect(incomplete).toBe(false);
			expect(resources).toMatchObject(dashboardCosts(attempt));
			const [idA, idB] = resources.map((resource) => resource.resourceId);
			expect(idA).not.toBe(idB);
			expect(resourceTimeline(events)).toEqual([
				["acquire", "resource.start", idA],
				["acquire", "resource.start", idB],
				["acquire", "resource.end", idB],
				["acquire", "resource.end", idA],
				["release", "resource.start", idA],
				["release", "resource.end", idA],
				["release", "resource.start", idB],
				["release", "resource.end", idB],
			]);
		},
	}),
);

test(
	"without reporting the same overlap preserves both errors and releases A then B",
	mint({
		setup: overlappingDashboards,
		exercise: ({ scenario }) =>
			captureOutcome(() => executeDefinition(scenario)),
		verify: (outcome, attempt) =>
			expectFailedAttempt(failureOf(outcome), attempt),
	}),
);

for (const { loss, reject, expectedEnds, expectedCosts } of [
	{
		loss: "resource start events",
		expectedCosts: dashboardCosts,
		expectedEnds: ["acquire", "acquire", "release", "release"],
		reject: (event: TestmintEvent) => event.kind === "resource.start",
	},
	{
		loss: "all resource events",
		expectedCosts: () => [],
		expectedEnds: [],
		reject: (event: TestmintEvent) =>
			event.kind === "resource.start" || event.kind === "resource.end",
	},
]) {
	test(
		`when the sink loses ${loss}, both failures survive and the recording is incomplete`,
		mint({
			setup: () => {
				const recording = recordingSink();
				const sink = {
					async emit(event: TestmintEvent) {
						if (reject(event)) throw new Error("disk full");
						recording.emit(event);
					},
				};
				return { ...overlappingDashboards(), sink, recording };
			},
			exercise: ({ scenario, sink }) =>
				captureOutcome(() => executeDefinition(scenario, { sink })),
			verify: (outcome, attempt) => {
				expectFailedAttempt(failureOf(outcome), attempt);
				const { events } = attempt.recording;
				const completed = events.filter(
					(event) => event.kind === "resource.end",
				);
				expect(completed.map((event) => event.operation)).toEqual(expectedEnds);
				expect(events.at(-1)).toMatchObject({
					kind: "attempt.end",
					status: "failed",
					reportingFailed: true,
				});
				const { resources, incomplete } = summarizeRecording(events);
				expect(incomplete).toBe(true);
				const survivingCosts = expectedCosts(attempt);
				expect(resources).toHaveLength(survivingCosts.length);
				for (const cost of survivingCosts)
					expect(resources).toContainEqual(expect.objectContaining(cost));
			},
		}),
	);
}

function resourceTimeline(events: TestmintEvent[]) {
	return events
		.filter(
			(event) =>
				event.kind === "resource.start" || event.kind === "resource.end",
		)
		.map((event) => [event.operation, event.kind, event.resourceId]);
}
