// The Response latency table's ordering (myusage-gow.54).
import type { ModelLatency } from "../../usage-payload";
import { modelKey } from "./modelStacks";
import { nextSort, sortedBy, sortParam, type TableSort } from "./tableSort";

/** A column of the Response latency table that can be sorted. */
export const LATENCY_SORT_KEYS = [
	"model",
	"responses",
	"p50",
	"p95",
	"p99",
] as const;

export type LatencySortKey = (typeof LATENCY_SORT_KEYS)[number];

export type LatencySort = TableSort<LatencySortKey>;

/** The table's sort in the address: `latency=<column>.<asc|desc>`. */
export const LATENCY_SORT_PARAM = sortParam("latency", LATENCY_SORT_KEYS);

/** The sort a press of a header gives: Model A to Z, figures largest first. */
export function nextLatencySort(
	current: LatencySort | null,
	key: LatencySortKey,
): LatencySort {
	return nextSort(current, key, key === "model" ? "asc" : "desc");
}

/**
 * The models, which come most timed responses first, in the order `sort` gives. Model sorts by the
 * name the table shows (`labelFor` of its key). A tie keeps the given order, whichever way the
 * column runs.
 */
export function sortModelLatency(
	rows: readonly ModelLatency[],
	sort: LatencySort | null,
	labelFor: (key: string) => string,
): ModelLatency[] {
	return sortedBy(rows, sort, {
		model: (row) => labelFor(modelKey(row)),
		responses: (row) => row.responses,
		p50: (row) => row.p50,
		p95: (row) => row.p95,
		p99: (row) => row.p99,
	});
}
