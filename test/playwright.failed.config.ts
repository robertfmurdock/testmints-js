import { defineConfig } from "@playwright/test";

export default defineConfig({
	testDir: ".",
	testMatch: "playwright.failed.spec.ts",
	reporter: [
		["list"],
		[
			"./playwright.reporter.ts",
			{
				outputDir:
					process.env.TESTMINTS_PLAYWRIGHT_OUTPUT ??
					".testmints-playwright-failed-fixture",
			},
		],
	],
});
