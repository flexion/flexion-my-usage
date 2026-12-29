import { describe, expect, it } from "vitest";
import type { DayBucket } from "../../usage-payload";
import { dayDistribution } from "./distribution";

function day(date: string, notionalCost: number, tokens = 0): DayBucket {
	return {
		day: date,
		byModel: {},
		bySource: {},
		notionalCost,
		tokens,
		responses: 0,
		tokenBuckets: {
			input: 0,
			output: 0,
			reasoning: 0,
			cacheRead: 0,
			cacheWrite: 0,
		},
	};
}

/** Days 2026-09-01.. costing `costs`, one each. */
function costDays(costs: number[]): DayBucket[] {
	return costs.map((cost, i) =>
		day(`2026-09-${String(i + 1).padStart(2, "0")}`, cost),
	);
}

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

	it("gives the mean, p5, p95 and standard deviation of the days with usage", () => {
		// Four $1 days and a $16 one: the mean is $4, each day sits $3 or $12 from it, so the
		// variance is (4 * 9 + 144) / 5 = 36 and the (population) standard deviation $6.
		const skewed = dayDistribution(costDays([1, 1, 1, 1, 16]), "cost");
		expect(skewed?.median).toBe(1);
		expect(skewed?.mean).toBe(4);
		expect(skewed?.stdDev).toBe(6);
		// Percentiles interpolate between ranks, as the median and p90 do.
		const ten = dayDistribution(
			costDays([10, 9, 8, 7, 6, 5, 4, 3, 2, 1]),
			"cost",
		);
		expect(ten?.p5).toBeCloseTo(1.45, 10);
		expect(ten?.p95).toBeCloseTo(9.55, 10);
		expect(ten?.mean).toBe(5.5);
		// Population, not sample: sqrt(82.5 / 10), not sqrt(82.5 / 9).
		expect(ten?.stdDev).toBeCloseTo(Math.sqrt(8.25), 10);
	});

	it("leaves quiet days out of the mean, the percentiles and the spread", () => {
		const padded = dayDistribution(
			costDays([0, 1, 0, 1, 0, 1, 0, 1, 0, 16, 0, 0]),
			"cost",
		);
		const bare = dayDistribution(costDays([1, 1, 1, 1, 16]), "cost");
		expect(padded?.mean).toBe(4);
		expect(padded?.stdDev).toBe(6);
		expect(padded?.p5).toBe(bare?.p5);
		expect(padded?.p95).toBe(bare?.p95);
		expect(padded?.median).toBe(bare?.median);
	});

	it("reads one active day as that day throughout, with no spread", () => {
		const one = dayDistribution(costDays([0, 5, 0]), "cost");
		expect(one?.mean).toBe(5);
		expect(one?.median).toBe(5);
		expect(one?.p5).toBe(5);
		expect(one?.p95).toBe(5);
		expect(one?.stdDev).toBe(0);
		expect(one?.meanBin).toBe(0);
	});

	it("recomputes the mean and spread over tokens when asked", () => {
		const days = [
			day("2026-09-01", 100, 10),
			day("2026-09-02", 1, 30),
			day("2026-09-03", 0, 0),
		];
		const dist = dayDistribution(days, "tokens");
		expect(dist?.mean).toBe(20);
		expect(dist?.stdDev).toBe(10);
		expect(dayDistribution(days, "cost")?.mean).toBe(50.5);
	});

	it("says which bin the mean falls in, apart from the median's when a heavy day pulls it up", () => {
		// Five days over five bins of width 3.2: the four $1 days (and so the median) in bin 0,
		// the $4 mean in bin 1, the $16 day in the last.
		const dist = dayDistribution(costDays([1, 1, 1, 1, 16]), "cost");
		expect(dist?.medianBin).toBe(0);
		expect(dist?.meanBin).toBe(1);
		// A mean on the heaviest day's value (all days alike) sits in the last bin.
		expect(dayDistribution(costDays([2, 2, 2]), "cost")?.meanBin).toBe(2);
	});
});
