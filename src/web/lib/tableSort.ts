// The press rule and the ordering every sortable table shares (myusage-gow.54).

export type SortDirection = "asc" | "desc";

/** A table's sort: the column's key and which way it runs. Null, in a table, is its default order. */
export interface TableSort<K extends string> {
	key: K;
	direction: SortDirection;
}

/**
 * The sort a press of a header gives: the first press of a column runs `firstDirection` (largest
 * first by default), the next press of the same column reverses it.
 */
export function nextSort<K extends string>(
	current: TableSort<K> | null,
	key: K,
	firstDirection: SortDirection = "desc",
): TableSort<K> {
	if (current?.key === key) {
		return { key, direction: current.direction === "asc" ? "desc" : "asc" };
	}
	return { key, direction: firstDirection };
}

/**
 * `rows`, which are in the table's default order, sorted by `sort`: numbers by size, strings A to Z
 * (localeCompare). A tie keeps the rows' order, whichever way the column runs. Null is the default
 * order. Returns a new array.
 */
export function sortedBy<T, K extends string>(
	rows: readonly T[],
	sort: TableSort<K> | null,
	values: Record<K, (row: T) => number | string>,
): T[] {
	if (!sort) return [...rows];
	const columnValue = values[sort.key];
	const sign = sort.direction === "asc" ? 1 : -1;
	// Array.prototype.sort is stable, so a tie (0) keeps the default order.
	return [...rows].sort((a, b) => {
		const x = columnValue(a);
		const y = columnValue(b);
		return typeof x === "number" && typeof y === "number"
			? sign * (x - y)
			: sign * String(x).localeCompare(String(y));
	});
}
