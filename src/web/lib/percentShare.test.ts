import { describe, expect, it } from "vitest";
import { OTHER_KEY, type SeriesRow } from "./modelStacks";
import { sumByKey, toPercentShares } from "./percentShare";

function sumOfPercents(shares: { percent: number }[]): number {
	// Percents are tenths, so sum in tenths to dodge floating-point drift.
	return shares.reduce((sum, s) => sum + Math.round(s.percent * 10), 0) / 10;
}

describe("sumByKey", () => {
	it("sums each key's column across days and ignores the date column", () => {
		const rows: SeriesRow[] = [
			{ date: "2026-09-01", a: 1, b: 2 },
			{ date: "2026-09-02", a: 3 },
			{ date: "2026-09-03", b: 4, c: 5 },
		];
		expect(Object.fromEntries(sumByKey(rows))).toEqual({ a: 4, b: 6, c: 5 });
	});

	it("never counts a number-like date as a series", () => {
		// Summed, "2026" would be a finite 2026 under a `date` key.
		const rows: SeriesRow[] = [
			{ date: "2026", a: 1 },
			{ date: "2027", a: 2 },
		];
		const sums = sumByKey(rows);
		expect(sums.has("date")).toBe(false);
		expect(Object.fromEntries(sums)).toEqual({ a: 3 });
	});

	it("is empty for no rows", () => {
		expect(sumByKey([]).size).toBe(0);
	});
});

describe("toPercentShares", () => {
	it("ranks largest first and reports each value with its percent", () => {
		const shares = toPercentShares(
			new Map([
				["small", 1],
				["big", 3],
			]),
		);
		expect(shares).toEqual([
			{ key: "big", value: 3, percent: 75 },
			{ key: "small", value: 1, percent: 25 },
		]);
	});

	it("breaks ties by key", () => {
		const shares = toPercentShares(
			new Map([
				["b", 1],
				["a", 1],
			]),
		);
		expect(shares.map((s) => s.key)).toEqual(["a", "b"]);
		expect(sumOfPercents(shares)).toBe(100);
	});

	it("keeps an input Other last even when it is bigger than every named key", () => {
		const shares = toPercentShares(
			new Map([
				[OTHER_KEY, 8],
				["a", 1],
				["b", 1],
			]),
		);
		expect(shares.map((s) => s.key)).toEqual(["a", "b", OTHER_KEY]);
		expect(shares.at(-1)).toEqual({ key: OTHER_KEY, value: 8, percent: 80 });
	});

	it("passes an input Other through as its own slice, not merged with a named key", () => {
		const shares = toPercentShares(
			new Map([
				[OTHER_KEY, 1],
				["a", 3],
			]),
		);
		expect(shares).toEqual([
			{ key: "a", value: 3, percent: 75 },
			{ key: OTHER_KEY, value: 1, percent: 25 },
		]);
	});

	it("percentages sum to 100 even when each rounds the wrong way", () => {
		const shares = toPercentShares(
			new Map([
				["a", 1],
				["b", 1],
				["c", 1],
			]),
		);
		expect(shares.map((s) => s.percent)).toEqual([33.4, 33.3, 33.3]);
		expect(sumOfPercents(shares)).toBe(100);
	});

	it("percentages sum to 100 for awkward, uneven totals", () => {
		const input = new Map<string, number>();
		for (let i = 1; i <= 8; i++) input.set(`m${i}`, i * i * 1.37);
		input.set(OTHER_KEY, 7 * 1.37);
		const shares = toPercentShares(input);
		expect(shares).toHaveLength(9);
		expect(shares.at(-1)?.key).toBe(OTHER_KEY);
		expect(sumOfPercents(shares)).toBe(100);
		for (const s of shares) expect(s.percent).toBeGreaterThanOrEqual(0);
	});

	it("is empty for an empty window", () => {
		expect(toPercentShares(new Map())).toEqual([]);
	});
});
