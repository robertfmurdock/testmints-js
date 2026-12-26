import type { Reporter, TestCase } from "vitest/node";
import {
	appendRunnerResult,
	completeManifest,
	type ReportingContext,
	startManifest,
} from "./reporting.js";

export class TestmintsReporter implements Reporter {
	#incomplete = false;

	constructor(private readonly context: ReportingContext) {}

	async onTestRunStart(): Promise<void> {
		try {
			await startManifest(this.context);
		} catch (error) {
			this.#incomplete = true;
			console.error(
				"Testmints reporting could not create its artifact directory.",
				error,
			);
		}
	}

	async onTestRunEnd(
		...[, , reason]: Parameters<NonNullable<Reporter["onTestRunEnd"]>>
	): Promise<void> {
		await completeManifest(
			this.context,
			this.#incomplete ? "incomplete" : "complete",
			reason,
		);
	}

	async onTestCaseResult(
		testCase: Pick<TestCase, "id" | "fullName" | "result"> & {
			module: Pick<TestCase["module"], "relativeModuleId">;
		},
	): Promise<void> {
		const result = testCase.result();
		if (
			result.state !== "passed" &&
			result.state !== "failed" &&
			result.state !== "skipped"
		)
			return;
		try {
			await appendRunnerResult(this.context, {
				testId: testCase.id,
				title: `${testCase.module.relativeModuleId} > ${testCase.fullName}`,
				status: result.state,
				// Known limit: a result can carry several errors, but RunnerResultEvent stores one,
				// so errors after the first are dropped. Carrying all result errors would remove this.
				...(result.errors?.[0] === undefined
					? {}
					: { error: result.errors[0] }),
			});
		} catch (error) {
			this.#incomplete = true;
			console.error(
				"Testmints reporting could not record a Vitest outcome.",
				error,
			);
		}
	}
}
