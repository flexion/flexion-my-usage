// The Daily Cost chart's By source stack (myusage-gow.24): each day's cost or tokens split by the
// source that produced them - opencode, Claude Code, Codex - instead of by model. Plain data in,
// plain data out, like modelStacks.ts, whose row shape it shares. There is no top-N fold: a page
// has a handful of sources, not dozens of models.
import type { DayBucket } from "../../usage-payload";
import { sortSources } from "../../usage-source";
import type { Metric } from "./chartMeasure";
import type { SeriesRow } from "./modelStacks";

/** Per day, each source's value under `metric` - one column per source with usage that day. */
export function sourceRows(days: DayBucket[], metric: Metric): SeriesRow[] {
	return days.map((day) => {
		const row: SeriesRow = { date: day.day };
		for (const [source, totals] of Object.entries(day.bySource)) {
			row[source] = metric === "tokens" ? totals.tokens : totals.notionalCost;
		}
		return row;
	});
}

/**
 * The sources with a positive total anywhere in `rows`, in the page's order rather than by size:
 * a source keeps its place in the stack and the legend from one window to the next.
 */
export function activeSources(rows: SeriesRow[]): string[] {
	const totals = new Map<string, number>();
	for (const row of rows) {
		for (const [key, value] of Object.entries(row)) {
			if (key !== "date")
				totals.set(key, (totals.get(key) ?? 0) + Number(value));
		}
	}
	return sortSources(
		[...totals].filter(([, total]) => total > 0).map(([key]) => key),
	);
}
