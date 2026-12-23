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

	it("skips values that are not finite numbers", () => {
		const rows: SeriesRow[] = [
			{ date: "2026-09-01", a: Number.NaN, b: 1 },
			{ date: "2026-09-02", a: 2, b: Number.POSITIVE_INFINITY },
		];
		expect(Object.fromEntries(sumByKey(rows))).toEqual({ a: 2, b: 1 });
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
			8,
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
			8,
		);
		expect(shares.map((s) => s.key)).toEqual(["a", "b"]);
		expect(sumOfPercents(shares)).toBe(100);
	});

	it("drops zero, negative and non-finite keys", () => {
		const shares = toPercentShares(
			new Map([
				["kept", 5],
				["zero", 0],
				["negative", -2],
				["nan", Number.NaN],
				["inf", Number.POSITIVE_INFINITY],
			]),
			8,
		);
		expect(shares.map((s) => s.key)).toEqual(["kept"]);
		expect(shares[0]?.percent).toBe(100);
	});

	it("folds everything past maxSlices into Other, always last", () => {
		const shares = toPercentShares(
			new Map([
				["a", 10],
				["b", 40],
				["c", 30],
				["d", 20],
			]),
			2,
		);
		expect(shares.map((s) => s.key)).toEqual(["b", "c", OTHER_KEY]);
		expect(shares.at(-1)).toEqual({ key: OTHER_KEY, value: 30, percent: 30 });
	});

	it("keeps Other last even when it is the biggest share", () => {
		const shares = toPercentShares(
			new Map([
				["a", 1],
				["b", 1],
				["c", 1],
				["d", 1],
				["e", 1],
			]),
			1,
		);
		expect(shares.map((s) => s.key)).toEqual(["a", OTHER_KEY]);
		expect(shares[1]?.percent).toBe(80);
	});

	it("merges an Other already in the input with whatever folds into it", () => {
		const shares = toPercentShares(
			new Map([
				[OTHER_KEY, 50],
				["a", 30],
				["b", 15],
				["c", 5],
			]),
			2,
		);
		expect(shares.map((s) => s.key)).toEqual(["a", "b", OTHER_KEY]);
		expect(shares.at(-1)?.value).toBe(55);
	});

	it("passes an input Other through unmerged when nothing folds", () => {
		const shares = toPercentShares(
			new Map([
				[OTHER_KEY, 1],
				["a", 3],
			]),
			8,
		);
		expect(shares).toEqual([
			{ key: "a", value: 3, percent: 75 },
			{ key: OTHER_KEY, value: 1, percent: 25 },
		]);
	});

	it("always keeps at least one named slice", () => {
		const shares = toPercentShares(
			new Map([
				["a", 2],
				["b", 1],
			]),
			0,
		);
		expect(shares.map((s) => s.key)).toEqual(["a", OTHER_KEY]);
	});

	it("percentages sum to 100 even when each rounds the wrong way", () => {
		const shares = toPercentShares(
			new Map([
				["a", 1],
				["b", 1],
				["c", 1],
			]),
			8,
		);
		expect(shares.map((s) => s.percent)).toEqual([33.4, 33.3, 33.3]);
		expect(sumOfPercents(shares)).toBe(100);
	});

	it("percentages sum to 100 for awkward, uneven totals", () => {
		const input = new Map<string, number>();
		for (let i = 1; i <= 11; i++) input.set(`m${i}`, i * i * 1.37);
		const shares = toPercentShares(input, 8);
		expect(shares).toHaveLength(9);
		expect(sumOfPercents(shares)).toBe(100);
		for (const s of shares) expect(s.percent).toBeGreaterThanOrEqual(0);
	});

	it("is empty for an empty window or a window of only zeros", () => {
		expect(toPercentShares(new Map(), 8)).toEqual([]);
		expect(
			toPercentShares(
				new Map([
					["a", 0],
					[OTHER_KEY, 0],
				]),
				8,
			),
		).toEqual([]);
	});
});
