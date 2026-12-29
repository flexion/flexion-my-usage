// The Response latency table's ordering (myusage-gow.54). Stub: the real ordering lands in the
// next stage.
import type { ModelLatency } from "../../usage-payload";
import { nextSort, type TableSort } from "./tableSort";

/** A column of the Response latency table that can be sorted. */
export type LatencySortKey = "model" | "responses" | "p50" | "p95" | "p99";

export type LatencySort = TableSort<LatencySortKey>;

/** The sort a press of a header gives: Model A to Z, figures largest first. */
export function nextLatencySort(
	current: LatencySort | null,
	key: LatencySortKey,
): LatencySort {
	return nextSort(current, key);
}

/**
 * The models, which come most timed responses first, in the order `sort` gives. Model sorts by the
 * name the table shows (`labelFor` of its key). A tie keeps the given order, whichever way the
 * column runs.
 */
export function sortModelLatency(
	rows: readonly ModelLatency[],
	_sort: LatencySort | null,
	_labelFor: (key: string) => string,
): ModelLatency[] {
	return [...rows];
}
