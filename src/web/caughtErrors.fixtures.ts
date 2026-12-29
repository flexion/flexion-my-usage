// Test support (myusage-gow.55): React reports every render error an error boundary catches on
// console.error, so a test of a boundary has to hold that report back, or the run is noise. A
// blanket mock would also swallow a console.error that is a real problem (an act() warning, a
// key warning, a failed prop type), so only the caught-error report is held, counted, and every
// other console.error call fails the test.
import { afterEach, beforeEach, expect, vi } from "vitest";

/**
 * Whether a console.error call is React's report of an error a boundary caught: a "%o" format, the
 * error, then the line "The above error occurred in the <Name> component."
 */
export function isCaughtErrorReport(args: readonly unknown[]): boolean {
	const [format, , named] = args;
	return (
		typeof format === "string" &&
		format.startsWith("%o") &&
		typeof named === "string" &&
		named.startsWith("The above error occurred in the <")
	);
}

/**
 * Call inside a describe (or at the top of a file). Each test then has console.error spied: React's
 * caught-error reports are held back and counted, anything else fails the test after it ran.
 */
export function holdCaughtErrorReports(): { readonly caught: unknown[][] } {
	const caught: unknown[][] = [];
	const unexpected: unknown[][] = [];
	let spy: { mockRestore(): void } | undefined;
	beforeEach(() => {
		caught.length = 0;
		unexpected.length = 0;
		spy = vi
			.spyOn(console, "error")
			.mockImplementation((...args: unknown[]) => {
				(isCaughtErrorReport(args) ? caught : unexpected).push(args);
			});
	});
	afterEach(() => {
		spy?.mockRestore();
		expect(unexpected).toEqual([]);
	});
	return { caught };
}
