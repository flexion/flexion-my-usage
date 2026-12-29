// Per-day efficiency figures for the Efficiency over time chart (myusage-gow.46): each day's
// average input per response, cache hit rate and tool-use rate, by the same formulas as
// efficiencyOf (src/usage-payload.ts) applied to one day's buckets instead of the window's.
import type { DayBucket, DayToolCounts } from "../../usage-payload";

/** One day's three figures. A figure the day cannot support is null: never 0. */
export interface EfficiencyDay {
	day: string;
	/** Input-side tokens (fresh input, cache reads, cache writes) per response; null with no responses. */
	avgInput: number | null;
	/** Cache reads over the input-side tokens, 0 to 1; null with no responses or no input-side tokens. */
	cacheHitRate: number | null;
	/** Responses that called a tool over those from sources that record tools, 0 to 1; null with none of the latter. */
	toolUseRate: number | null;
}

/** Every day of `days`, in order, with its figures; tool counts are matched to a day by its date. */
export function efficiencyDays(
	_days: DayBucket[],
	_toolDays: DayToolCounts[],
): EfficiencyDay[] {
	return [];
}
