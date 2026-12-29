import { describe, expect, it } from "vitest";
import {
	type DayBucket,
	type DayToolCounts,
	efficiencyOf,
	type TokenBuckets,
} from "../../usage-payload";
import { efficiencyDays } from "./efficiencySeries";

/** A day with `responses` responses and the given token buckets (the rest zero). */
function day(
	date: string,
	responses: number,
	buckets: Partial<TokenBuckets> = {},
): DayBucket {
	const tokenBuckets = {
		input: 0,
		output: 0,
		reasoning: 0,
		cacheRead: 0,
		cacheWrite: 0,
		...buckets,
	};
	return {
		day: date,
		byModel: {},
		bySource: {},
		notionalCost: 0,
		tokens: Object.values(tokenBuckets).reduce((a, b) => a + b, 0),
		responses,
		tokenBuckets,
	};
}

function tools(
	date: string,
	toolReportingResponses: number,
	toolUsingResponses: number,
): DayToolCounts {
	return { day: date, toolReportingResponses, toolUsingResponses };
}

describe("efficiencyDays", () => {
	it("gives each day's average input per response and cache hit rate from its own buckets", () => {
		// 100,000 input-side tokens (10,000 fresh, 90,000 cache reads) over 10 responses; the
		// second day has 80,000 fresh over 2.
		const got = efficiencyDays(
			[
				day("2026-09-01", 10, { input: 10_000, cacheRead: 90_000 }),
				day("2026-09-02", 2, { input: 80_000 }),
			],
			[tools("2026-09-01", 10, 4), tools("2026-09-02", 0, 0)],
		);
		expect(got.map((d) => d.day)).toEqual(["2026-09-01", "2026-09-02"]);
		expect(got[0]?.avgInput).toBe(10_000);
		expect(got[0]?.cacheHitRate).toBeCloseTo(0.9, 10);
		expect(got[1]?.avgInput).toBe(40_000);
		expect(got[1]?.cacheHitRate).toBe(0);
	});

	it("counts fresh input, cache reads and cache writes as input-side, and output and reasoning as not", () => {
		const [got] = efficiencyDays(
			[
				day("2026-09-01", 4, {
					input: 100,
					cacheRead: 300,
					cacheWrite: 200,
					output: 9_999,
					reasoning: 9_999,
				}),
			],
			[],
		);
		// 600 input-side tokens over 4 responses; 300 of the 600 are cache reads.
		expect(got?.avgInput).toBe(150);
		expect(got?.cacheHitRate).toBe(0.5);
	});

	it("agrees with efficiencyOf on the same figures, as the window's tiles are made", () => {
		const cases: [DayBucket, DayToolCounts][] = [
			[
				day("2026-09-01", 7, { input: 1_234, cacheRead: 5_678 }),
				tools("2026-09-01", 7, 3),
			],
			[
				day("2026-09-02", 3, { input: 10, cacheRead: 20, cacheWrite: 30 }),
				tools("2026-09-02", 2, 2),
			],
			[day("2026-09-03", 1, { cacheWrite: 4_000 }), tools("2026-09-03", 1, 0)],
		];
		for (const [bucket, toolCounts] of cases) {
			const window = efficiencyOf({
				responses: bucket.responses,
				input: bucket.tokenBuckets.input,
				output: bucket.tokenBuckets.output,
				reasoning: bucket.tokenBuckets.reasoning,
				reasoningReportedOutput: 0,
				reasoningReportedResponses: 0,
				cacheRead: bucket.tokenBuckets.cacheRead,
				cacheWrite: bucket.tokenBuckets.cacheWrite,
				toolReportingResponses: toolCounts.toolReportingResponses,
				toolUsingResponses: toolCounts.toolUsingResponses,
				toolCalls: [],
			});
			const [got] = efficiencyDays([bucket], [toolCounts]);
			expect(got?.avgInput).toBe(window?.avgInputPerResponse);
			expect(got?.cacheHitRate).toBe(window?.cacheHitRate);
			expect(got?.toolUseRate).toBe(window?.toolUseRate);
		}
	});

	it("gives the tool-use rate over only the responses from sources that record tool calls", () => {
		// 10 responses in the day, but only 5 from a source that records tools: 2 of those called one.
		const [got] = efficiencyDays(
			[day("2026-09-01", 10, { input: 100 })],
			[tools("2026-09-01", 5, 2)],
		);
		expect(got?.toolUseRate).toBe(0.4);
	});

	it("has nothing for a day with no responses: no figure of any kind, never a zero", () => {
		const got = efficiencyDays(
			[day("2026-09-01", 0), day("2026-09-02", 2, { input: 10 })],
			[tools("2026-09-01", 0, 0), tools("2026-09-02", 2, 1)],
		);
		expect(got[0]).toEqual({
			day: "2026-09-01",
			avgInput: null,
			cacheHitRate: null,
			toolUseRate: null,
		});
		expect(got[1]?.avgInput).toBe(5);
	});

	it("has no cache hit rate for a day with responses but no input-side tokens, and an average of a real zero", () => {
		// Output-only responses: nothing to divide the cache reads by.
		const [got] = efficiencyDays(
			[day("2026-09-01", 3, { output: 500 })],
			[tools("2026-09-01", 3, 1)],
		);
		expect(got?.cacheHitRate).toBeNull();
		expect(got?.avgInput).toBe(0);
		expect(got?.toolUseRate).toBeCloseTo(1 / 3, 10);
	});

	it("has no tool-use rate for a day with no tool-reporting response, and a real 0 when they answered without a tool", () => {
		const got = efficiencyDays(
			[
				day("2026-09-01", 4, { input: 100 }),
				day("2026-09-02", 4, { input: 100 }),
			],
			[tools("2026-09-01", 0, 0), tools("2026-09-02", 4, 0)],
		);
		expect(got[0]?.toolUseRate).toBeNull();
		expect(got[1]?.toolUseRate).toBe(0);
		// The other two figures do not depend on the tool counts.
		expect(got[0]?.avgInput).toBe(25);
		expect(got[0]?.cacheHitRate).toBe(0);
	});

	it("matches tool counts to a day by its date, and has no tool-use rate for a day with no entry", () => {
		const got = efficiencyDays(
			[
				day("2026-09-01", 2, { input: 10 }),
				day("2026-09-02", 2, { input: 10 }),
				day("2026-09-03", 2, { input: 10 }),
			],
			[tools("2026-09-03", 2, 1), tools("2026-09-01", 2, 2)],
		);
		expect(got.map((d) => d.toolUseRate)).toEqual([1, null, 0.5]);
	});

	it("is empty for a window with no days", () => {
		expect(efficiencyDays([], [])).toEqual([]);
	});

	it("keeps the days' order, one entry for every day including the quiet ones", () => {
		const dates = ["2026-08-30", "2026-08-31", "2026-09-01", "2026-09-02"];
		const got = efficiencyDays(
			dates.map((d, i) => day(d, i % 2, { input: 10 * (i % 2) })),
			dates.map((d) => tools(d, 0, 0)),
		);
		expect(got.map((d) => d.day)).toEqual(dates);
		expect(got.map((d) => d.avgInput)).toEqual([null, 10, null, 10]);
	});
});
