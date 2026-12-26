import { writeFile } from "node:fs/promises";
import { resolve } from "node:path";
import { afterEach, assert, expect, test, vi } from "vitest";
import {
	createTemplate,
	executeDefinition,
	type ResourceScope,
	type TestmintEvent,
} from "../src/core.js";
import { readRun } from "../src/node.js";
import {
	completeManifest,
	NdjsonEventSink,
	startManifest,
} from "../src/reporting.js";
import { mint } from "../src/vitest.js";
import { captureOutcome, failureOf } from "./capture-outcome.js";
import { recordVitestRun } from "./saved-runs.js";
import { temporaryDirectory } from "./temporary-directory.js";

afterEach(() => {
	vi.useRealTimers();
});

async function profileRecording(scope: ResourceScope) {
	const outputDir = await temporaryDirectory(scope, "profile recordings");
	const context = { outputDir, runId: "profiles" };
	const directory = resolve(outputDir, context.runId);
	const events: TestmintEvent[] = [];
	vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout", "performance"] });
	return {
		events,
		attempt(attemptId: string) {
			return {
				sink: {
					emit(event: TestmintEvent) {
						events.push(event);
					},
				},
				eventContext: {
					runId: context.runId,
					producerId: "worker",
					attemptId,
					testId: attemptId,
					title: attemptId,
				},
			};
		},
		async save() {
			await startManifest(context);
			const sink = new NdjsonEventSink(context);
			for (const event of events) await sink.emit(event);
			await writeFile(resolve(directory, "events", "runner.ndjson"), "");
			await completeManifest(context, "complete");
			return directory;
		},
	};
}

function delay(ms: number) {
	return new Promise<void>((resolve) => setTimeout(resolve, ms));
}

test(
	"two overlapping setups wait for one login and a third reuses it",
	mint({
		setup: async ({ scope }) => {
			const recording = await profileRecording(scope);
			const login = vi.fn(async () => {
				await delay(10);
				return { token: "private-member-token" };
			});
			const memberMint = createTemplate({ shared: login });
			const profile = memberMint({
				setup: async ({ token }) => {
					await delay(2);
					return token;
				},
				exercise: (token) => token.length,
				verify: (length) => expect(length).toBeGreaterThan(0),
			});
			return { login, profile, recording };
		},
		exercise: async ({ profile, recording }) => {
			const first = executeDefinition(profile, recording.attempt("first"));
			await vi.advanceTimersByTimeAsync(4);
			const second = executeDefinition(profile, recording.attempt("second"));
			await vi.runAllTimersAsync();
			await Promise.all([first, second]);
			const third = executeDefinition(profile, recording.attempt("third"));
			await vi.runAllTimersAsync();
			await third;
			return readRun(await recording.save());
		},
		verify: ({ preparations, attempts, incomplete }, { login, recording }) => {
			expect(login).toHaveBeenCalledOnce();
			expect(JSON.stringify(recording.events)).not.toContain(
				"private-member-token",
			);
			expect(
				recording.events.filter((event) => event.kind === "shared.prepare"),
			).toHaveLength(1);
			expect(incomplete).toBe(false);
			expect(preparations).toMatchObject([
				{ status: "passed", durationMs: 10 },
			]);
			const [loginCost] = preparations;
			assert(loginCost);
			for (const [attemptId, mode, waitMs, setupMs] of [
				["first", "wait", 10, 12],
				["second", "wait", 6, 8],
				["third", "reuse", 0, 2],
			] as const) {
				const attempt = attempts.find((a) => a.attemptId === attemptId);
				assert(attempt);
				expect(attempt.sharedUses).toMatchObject([
					{ preparationId: loginCost.preparationId, mode, waitMs },
				]);
				expect(
					attempt.phases.find((phase) => phase.phase === "setup")?.durationMs,
				).toBe(setupMs);
			}
		},
	}),
);

test(
	"a Vitest retry reuses the member login while the admin mint prepares separately in the same worker",
	mint({
		setup: ({ scope }) =>
			recordVitestRun(scope, "passed", "test/fixtures/shared-login.case.ts"),
		exercise: (directory) => readRun(directory),
		verify: ({ preparations, attempts, incomplete }) => {
			expect(incomplete).toBe(false);
			expect(preparations).toHaveLength(2);
			const member = attempts.filter((attempt) =>
				attempt.title.includes("member profile"),
			);
			const admin = attempts.find((attempt) =>
				attempt.title.includes("admin profile"),
			);
			const first = member.find((attempt) => attempt.status === "failed");
			const retry = member.find((attempt) => attempt.status === "passed");
			assert(first && retry && admin);
			expect(
				first.phases.find((phase) => phase.phase === "exercise")?.error
					?.message,
			).toBe("Temporarily offline");
			expect(retry.testId).toBe(first.testId);
			expect(retry.producerId).toBe(first.producerId);
			expect(admin.producerId).toBe(first.producerId);
			const memberId = first.sharedUses[0]?.preparationId;
			const adminId = admin.sharedUses[0]?.preparationId;
			expect(memberId).not.toBe(adminId);
			expect(first.sharedUses).toMatchObject([{ mode: "wait" }]);
			expect(retry.sharedUses).toMatchObject([
				{ mode: "reuse", preparationId: memberId, waitMs: 0 },
			]);
			expect(admin.sharedUses).toMatchObject([{ mode: "wait" }]);
			for (const preparationId of [memberId, adminId]) {
				expect(preparations).toContainEqual(
					expect.objectContaining({
						preparationId,
						producerId: first.producerId,
						status: "passed",
					}),
				);
			}
		},
	}),
);

test(
	"a rejected login is measured once and the next attempt reuses the rejection",
	mint({
		setup: async ({ scope }) => {
			const recording = await profileRecording(scope);
			const denied = new Error("Login denied");
			const login = vi.fn(async () => {
				vi.advanceTimersByTime(7);
				throw denied;
			});
			const memberMint = createTemplate({ shared: login });
			const profile = memberMint({
				setup: () => undefined,
				exercise: () => undefined,
				verify: () => undefined,
			});
			return { profile, denied, recording, login };
		},
		exercise: async ({ profile, recording }) => {
			const first = await captureOutcome(() =>
				executeDefinition(profile, recording.attempt("first")),
			);
			const next = await captureOutcome(() =>
				executeDefinition(profile, recording.attempt("next")),
			);
			return { first, next, run: await readRun(await recording.save()) };
		},
		verify: ({ first, next, run }, { denied, login }) => {
			expect(login).toHaveBeenCalledOnce();
			expect(failureOf(first)).toBe(denied);
			expect(failureOf(next)).toBe(denied);
			expect(run.incomplete).toBe(false);
			expect(run.preparations).toMatchObject([
				{ status: "failed", durationMs: 7 },
			]);
			const [loginCost] = run.preparations;
			assert(loginCost);
			expect(run.attempts).toMatchObject([
				{
					attemptId: "first",
					sharedUses: [
						{ mode: "wait", waitMs: 7, preparationId: loginCost.preparationId },
					],
				},
				{
					attemptId: "next",
					sharedUses: [
						{
							mode: "reuse",
							waitMs: 0,
							preparationId: loginCost.preparationId,
						},
					],
				},
			]);
		},
	}),
);
