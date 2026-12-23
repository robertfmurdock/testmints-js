import { defineConfig } from "vitest/config";
import type { Reporter } from "vitest/node";

import { testmintsVitest } from "../../src/vitest.js";

const reporter: Reporter = {
	onTestRunEnd() {
		console.log("configured reporter ran");
	},
};

export default defineConfig({
	test: {
		include: ["test/fixtures/reporting.case.ts"],
		reporters: [reporter],
	},
	plugins: [
		testmintsVitest({
			outputDir: process.env.TESTMINTS_VITEST_OUTPUT ?? ".testmints-fixture",
		}),
	],
});
