// Test support for the month-to-date projection (myusage-gow.31): the days a month-to-date
// window holds, built from the cost of each day, the 1st first. Shared by the helper's, the KPI
// row's and the page's tests, so each states its months the same way.
import type { DayBucket } from "../../usage-payload";

/** Every day of `month` (1-12) from the 1st through `costs.length`, each costing what `costs` says. */
export function monthDays(
	year: number,
	month: number,
	costs: number[],
): DayBucket[] {
	const mm = String(month).padStart(2, "0");
	return costs.map((notionalCost, i) => ({
		day: `${year}-${mm}-${String(i + 1).padStart(2, "0")}`,
		byModel: {},
		bySource: {},
		notionalCost,
		tokens: notionalCost === 0 ? 0 : 10,
		responses: notionalCost === 0 ? 0 : 1,
		tokenBuckets: {
			input: 0,
			output: 0,
			reasoning: 0,
			cacheRead: 0,
			cacheWrite: 0,
		},
	}));
}

/** `count` days that each cost `each`. */
export function evenCosts(count: number, each: number): number[] {
	return Array.from({ length: count }, () => each);
}

/** The sum of `costs`, worked out here so a test never reads it back from the code under test. */
export function sum(costs: number[]): number {
	return costs.reduce((total, cost) => total + cost, 0);
}
