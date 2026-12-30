import { describe, expect, it } from "vitest";
import {
	type DayBucket,
	type DayToolCounts,
	efficiencyOf,
	type TokenBuckets,
} from "../../usage-payload";
import { efficiencyDays, outlierDays } from "./efficiencySeries";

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
			[tools("2026-09-01", 0, 0)],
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

/** One response a day, so each day's average input is `inputs[i]`; 0 is a quiet day (no response). */
function rowsAveraging(...inputs: number[]) {
	const days = inputs.map((input, i) => {
		const date = `2026-09-${String(i + 1).padStart(2, "0")}`;
		return input === 0 ? day(date, 0) : day(date, 1, { input });
	});
	return efficiencyDays(
		days,
		days.map((d) => tools(d.day, 0, 0)),
	);
}

const outlierNames = (...inputs: number[]) =>
	outlierDays(rowsAveraging(...inputs)).map((row) => row.day);

describe("outlierDays", () => {
	it("names a day whose average input is more than 3 times the median of the days, with its figures", () => {
		const got = outlierDays(
			rowsAveraging(10_000, 10_000, 12_000, 14_000, 200_000),
		);
		expect(got.map((row) => row.day)).toEqual(["2026-09-05"]);
		expect(got[0]?.avgInput).toBe(200_000);
	});

	it("does not name the largest day when it is within 3 times the median", () => {
		expect(outlierNames(10_000, 10_000, 12_000, 14_000, 30_000)).toEqual([]);
	});

	it("does not name a day at exactly 3 times the median, and names one just above it", () => {
		expect(outlierNames(10_000, 10_000, 10_000, 30_000)).toEqual([]);
		expect(outlierNames(10_000, 10_000, 10_000, 30_001)).toEqual([
			"2026-09-04",
		]);
	});

	it("takes the median by interpolating percentile(), not by picking the middle day", () => {
		// Median of 10k, 10k, 20k, 50k is 15k (between the two middle days): 3 times is 45k, so 50k is
		// an outlier. A middle day picked by rank (20k) would put the line at 60k and name nothing.
		expect(outlierNames(10_000, 10_000, 20_000, 50_000)).toEqual([
			"2026-09-04",
		]);
		expect(outlierNames(10_000, 10_000, 20_000, 40_000)).toEqual([]);
	});

	it("sorts the days by number before taking the median, whatever order and digit counts they come in", () => {
		// Median of 9k, 9k, 30k, 40k, 100k is 30k, so only 100k is above 90k. Unsorted, or sorted as
		// text (100000 before 30000), the middle day is another and the line moves.
		expect(outlierNames(9_000, 9_000, 100_000, 30_000, 40_000)).toEqual([
			"2026-09-03",
		]);
	});

	it("counts a day with a response but no input-side tokens as a zero day, not a quiet one", () => {
		// Three days average 0 and one 10k: the median is 0, so the 10k day is above 3 times it.
		const days = [
			day("2026-09-01", 1),
			day("2026-09-02", 1),
			day("2026-09-03", 1),
			day("2026-09-04", 1, { input: 10_000 }),
		];
		const rows = efficiencyDays(
			days,
			days.map((d) => tools(d.day, 0, 0)),
		);
		expect(outlierDays(rows).map((row) => row.day)).toEqual(["2026-09-04"]);
	});

	it("names every day above the line, in day order", () => {
		expect(
			outlierNames(100_000, 1_000, 1_000, 1_000, 1_000, 90_000, 1_000),
		).toEqual(["2026-09-01", "2026-09-06"]);
	});

	it("names nothing for one day alone, or for days that are all equal", () => {
		expect(outlierNames(500_000)).toEqual([]);
		expect(outlierNames(7_000, 7_000, 7_000, 7_000)).toEqual([]);
	});

	it("takes the median over days with a response only: quiet days never pull it down or count", () => {
		// With the three quiet days read as 0 the median would be 0 and every busy day an outlier.
		const busy = [10_000, 10_000, 12_000, 40_000];
		expect(outlierNames(0, ...busy, 0, 0)).toEqual(["2026-09-05"]);
		expect(outlierNames(0, 0, 10_000, 0, 0)).toEqual([]);
	});

	it("names nothing for a window with no day that has a response", () => {
		expect(outlierNames(0, 0)).toEqual([]);
		expect(outlierDays([])).toEqual([]);
	});
});
