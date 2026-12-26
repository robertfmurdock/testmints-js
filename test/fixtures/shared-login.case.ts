import { expect, test, vi } from "vitest";
import { createMint } from "../../src/vitest.js";

const memberMint = createMint({ shared: () => ({ role: "member" }) });
const adminMint = createMint({ shared: () => ({ role: "admin" }) });
const loadProfile = vi
	.fn((role: string) => role)
	.mockImplementationOnce(() => {
		throw new Error("Temporarily offline");
	});

test(
	"loads the member profile",
	{ retry: 1 },
	memberMint({
		setup: ({ role }) => role,
		exercise: loadProfile,
		verify: (role) => expect(role).toBe("member"),
	}),
);

test(
	"loads the admin profile",
	adminMint({
		setup: ({ role }) => role,
		exercise: loadProfile,
		verify: (role) => expect(role).toBe("admin"),
	}),
);
