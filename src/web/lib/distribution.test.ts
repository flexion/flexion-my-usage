import { describe, expect, it } from "vitest";
import type { DayBucket } from "../../usage-payload";
import { dayDistribution, percentile } from "./distribution";

function day(date: string, notionalCost: number, tokens = 0): DayBucket {
	return { day: date, byModel: {}, notionalCost, tokens, responses: 0 };
}

/** Days 2026-09-01.. costing `costs`, one each. */
function costDays(costs: number[]): DayBucket[] {
	return costs.map((cost, i) =>
		day(`2026-09-${String(i + 1).padStart(2, "0")}`, cost),
	);
}

describe("percentile", () => {
	it("interpolates linearly between the two nearest ranks of a sorted list", () => {
		const sorted = [1, 2, 3, 4];
		expect(percentile(sorted, 0)).toBe(1);
		expect(percentile(sorted, 0.5)).toBe(2.5);
		expect(percentile(sorted, 1)).toBe(4);
		expect(percentile([10], 0.9)).toBe(10);
	});
});

describe("dayDistribution", () => {
	it("has nothing to show for a window with no usage at all", () => {
		expect(dayDistribution(costDays([0, 0, 0]), "cost")).toBeNull();
		expect(dayDistribution([], "cost")).toBeNull();
	});

	it("counts only days with usage, so a quiet day does not drag the typical day to zero", () => {
		const dist = dayDistribution(costDays([0, 4, 0, 0, 8, 0]), "cost");
		expect(dist?.activeDays).toBe(2);
		expect(dist?.median).toBe(6);
	});

	it("marks the median and p90 day, with p90 interpolated between ranks", () => {
		const dist = dayDistribution(
			costDays([10, 9, 8, 7, 6, 5, 4, 3, 2, 1]),
			"cost",
		);
		expect(dist?.median).toBe(5.5);
		expect(dist?.p90).toBeCloseTo(9.1, 10);
	});

	it("reads tokens instead of cost when asked", () => {
		const days = [
			day("2026-09-01", 100, 10),
			day("2026-09-02", 1, 30),
			day("2026-09-03", 0, 0),
		];
		const dist = dayDistribution(days, "tokens");
		expect(dist?.activeDays).toBe(2);
		expect(dist?.median).toBe(20);
		expect(dist?.heaviest).toEqual({ day: "2026-09-02", value: 30 });
		expect(dayDistribution(days, "cost")?.heaviest).toEqual({
			day: "2026-09-01",
			value: 100,
		});
	});

	it("names the heaviest day, the earliest when two tie", () => {
		const dist = dayDistribution(costDays([2, 7, 3, 7]), "cost");
		expect(dist?.heaviest).toEqual({ day: "2026-09-02", value: 7 });
	});

	it("bins from zero to the heaviest day, every active day in exactly one bin", () => {
		const dist = dayDistribution(costDays([1, 2, 3, 4, 10]), "cost");
		const bins = dist?.bins ?? [];
		expect(bins).toHaveLength(5);
		expect(bins[0]?.from).toBe(0);
		expect(bins[bins.length - 1]?.to).toBe(10);
		// Each bin starts where the one before it ended.
		for (let i = 1; i < bins.length; i++) {
			expect(bins[i]?.from).toBe(bins[i - 1]?.to);
		}
		expect(bins.map((b) => b.count)).toEqual([1, 2, 1, 0, 1]);
		expect(bins.reduce((sum, b) => sum + b.count, 0)).toBe(5);
	});

	it("puts a value on a bin edge in the upper bin, and the heaviest day in the last bin", () => {
		// Width 2 over 0-10 with five days: bins [0,2) [2,4) [4,6) [6,8) [8,10].
		const dist = dayDistribution(costDays([2, 4, 6, 8, 10]), "cost");
		expect(dist?.bins.map((b) => b.count)).toEqual([0, 1, 1, 1, 2]);
	});

	it("says which bin the median and p90 fall in", () => {
		const dist = dayDistribution(
			costDays([1, 1, 1, 1, 1, 1, 1, 1, 1, 10]),
			"cost",
		);
		// Ten days, ten bins of width 1: nine days of 1 sit in bin 1, the 10 in bin 9.
		expect(dist?.bins.map((b) => b.count)).toEqual([
			0, 9, 0, 0, 0, 0, 0, 0, 0, 1,
		]);
		expect(dist?.medianBin).toBe(1);
		expect(dist?.p90Bin).toBe(1);
		const heavy = dayDistribution(
			costDays([1, 1, 1, 1, 1, 1, 1, 10, 10, 10]),
			"cost",
		);
		expect(heavy?.medianBin).toBe(1);
		expect(heavy?.p90Bin).toBe(9);
	});

	it("uses fewer bins than days would allow when there are only a few, and caps them for many", () => {
		expect(dayDistribution(costDays([3]), "cost")?.bins).toHaveLength(1);
		expect(dayDistribution(costDays([3, 5]), "cost")?.bins).toHaveLength(2);
		const many = costDays(Array.from({ length: 90 }, (_, i) => i + 1));
		expect(dayDistribution(many, "cost")?.bins).toHaveLength(10);
	});

	it("ends the last bin exactly at the heaviest day, even where width times the bin count drifts from it", () => {
		// 0.007 / 3 * 3 is 0.007000000000000001, so a last edge computed as (i + 1) * width would
		// not equal the heaviest day.
		const dist = dayDistribution(costDays([0.001, 0.002, 0.007]), "cost");
		expect(dist?.bins[2]?.to).toBe(0.007);
		expect(dist?.bins.map((b) => b.count)).toEqual([2, 0, 1]);
	});

	it("handles a window of one active day, and of identical days", () => {
		const one = dayDistribution(costDays([0, 5]), "cost");
		expect(one?.median).toBe(5);
		expect(one?.p90).toBe(5);
		expect(one?.bins).toEqual([{ from: 0, to: 5, count: 1 }]);
		expect(one?.medianBin).toBe(0);
		const same = dayDistribution(costDays([2, 2, 2]), "cost");
		expect(same?.median).toBe(2);
		expect(same?.p90).toBe(2);
		// Three days of $2 over three bins of width 2/3: all of them in the last bin.
		expect(same?.bins.map((b) => b.count)).toEqual([0, 0, 3]);
		expect(same?.medianBin).toBe(2);
		expect(same?.p90Bin).toBe(2);
	});
});
