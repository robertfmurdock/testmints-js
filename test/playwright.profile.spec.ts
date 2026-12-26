import { expect, test } from "@playwright/test";
import { mint } from "../src/playwright.js";

const requested = { name: "Ada", locale: "en-GB" };
const stale = { name: "Grace", locale: "fr-FR" };

function profileSession(overrides: Partial<typeof requested> = {}) {
	return {
		save: async (profile: typeof requested) => ({ ...profile, ...overrides }),
		close: () => undefined,
	};
}

async function verifySoftly(checks: () => void | Promise<void>) {
	const attempt = test.info();
	const before = attempt.errors.length;
	await checks();
	const failures = attempt.errors.length - before;
	if (failures > 0)
		throw new Error(`Playwright errors during verify: ${failures}`);
}

function checkProfile(saved: typeof requested) {
	return verifySoftly(async () => {
		await expect
			.soft(Promise.resolve(saved.name))
			.resolves.toBe(requested.name);
		expect.soft(saved.locale).toBe(requested.locale);
	});
}

test("saving a profile returns both requested fields", () =>
	mint({
		setup: () => profileSession(),
		exercise: (session) => session.save(requested),
		verify: checkProfile,
	}));

test("only the stale locale counts toward verify after an earlier soft error", async () => {
	expect.soft("offline").toBe("online");
	await mint({
		setup: () => profileSession({ locale: stale.locale }),
		exercise: (session) => session.save(requested),
		verify: checkProfile,
	});
});

test("saving a profile reports both stale fields", () =>
	mint({
		setup: ({ scope }) =>
			scope.using(
				"profile session",
				() => profileSession(stale),
				(session) => session.close(),
			),
		exercise: (session) => session.save(requested),
		verify: checkProfile,
	}));

test("a stale name remains visible when the locale lookup throws", () =>
	mint({
		setup: () => profileSession(stale),
		exercise: (session) => session.save(requested),
		verify: (saved) =>
			verifySoftly(() => {
				expect.soft(saved.name).toBe(requested.name);
				throw new Error("locale lookup failed");
			}),
	}));

test("a stale name remains visible when the locale lookup rejects", () =>
	mint({
		setup: () => profileSession(stale),
		exercise: (session) => session.save(requested),
		verify: (saved) =>
			verifySoftly(async () => {
				expect.soft(saved.name).toBe(requested.name);
				await Promise.reject(new Error("locale request rejected"));
			}),
	}));

test("an earlier soft error stays outside a successful profile verification", async () => {
	expect.soft("offline").toBe("online");
	await mint({
		setup: () => profileSession(),
		exercise: (session) => session.save(requested),
		verify: checkProfile,
	});
});

test("both stale fields remain visible when profile reset and session close fail", () =>
	mint({
		setup: ({ scope }) =>
			scope.using(
				"profile session",
				() => profileSession(stale),
				() => {
					throw new Error("session close failed");
				},
			),
		exercise: (session) => session.save(requested),
		verify: checkProfile,
		teardown: () => {
			throw new Error("profile reset failed");
		},
	}));
