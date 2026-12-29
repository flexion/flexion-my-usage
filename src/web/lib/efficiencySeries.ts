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

/** The same shape as the window's `ratio` in efficiencyOf: null, not 0, when there is nothing to divide by. */
function ratio(part: number, whole: number): number | null {
	return whole === 0 ? null : part / whole;
}

/**
 * Every day of `days`, in order, with its figures. `toolDays` pairs with `days` by position, as
 * the data route sends them (one per day, same order). A day with no responses has no figure of
 * any kind.
 */
export function efficiencyDays(
	days: DayBucket[],
	toolDays: DayToolCounts[],
): EfficiencyDay[] {
	return days.map((day, i) => {
		const tools = toolDays[i] as DayToolCounts;
		if (day.responses === 0) {
			return {
				day: day.day,
				avgInput: null,
				cacheHitRate: null,
				toolUseRate: null,
			};
		}
		const { input, cacheRead, cacheWrite } = day.tokenBuckets;
		const inputSide = input + cacheRead + cacheWrite;
		return {
			day: day.day,
			avgInput: inputSide / day.responses,
			cacheHitRate: ratio(cacheRead, inputSide),
			toolUseRate: ratio(
				tools.toolUsingResponses,
				tools.toolReportingResponses,
			),
		};
	});
}

/**
 * The chart in a sentence: its title, the span, what is drawn, and where the figures are. The
 * tool-use rate is named only when the chart draws it. `rows` is never empty: the chart is not
 * drawn for a window with no responses.
 */
export function efficiencySummary(
	title: string,
	rows: EfficiencyDay[],
	withTools: boolean,
): string {
	const first = (rows[0] as EfficiencyDay).day;
	const last = (rows[rows.length - 1] as EfficiencyDay).day;
	const span =
		rows.length === 1
			? `1 day, ${first}`
			: `${rows.length} days from ${first} to ${last}`;
	return `${title}, ${span}. Bars show the average input per response; ${withTools ? "lines show the cache hit rate and the tool-use rate" : "a line shows the cache hit rate"}, on a 0 to 100% axis. The data table below has every figure.`;
}
