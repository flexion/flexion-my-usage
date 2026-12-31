// The press rule and the ordering every sortable table shares (myusage-gow.54), and how a table's
// sort is kept in the page URL's query string (myusage-gow.74).
import { withParam } from "./urlChoice";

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

/** Whether two sorts are the same one: both the default order, or the same column the same way. */
export function sameSort<K extends string>(
	a: TableSort<K> | null,
	b: TableSort<K> | null,
): boolean {
	return a?.key === b?.key && a?.direction === b?.direction;
}

const DIRECTIONS: readonly SortDirection[] = ["asc", "desc"];

/**
 * Reading and writing one table's sort in the query string, as `<param>=<column>.<asc|desc>`
 * (`latency=p95.desc`) over the table's own columns. A value that is not one of them (an empty
 * one, an unknown column or direction, an edited link) reads as null, the default order, which
 * writes no parameter. A write leaves every other parameter as it was. Pair the two with
 * useUrlParam and `sameSort`.
 */
export function sortParam<K extends string>(
	param: string,
	columns: readonly K[],
): {
	read: (search: string) => TableSort<K> | null;
	write: (search: string, sort: TableSort<K> | null) => string;
} {
	return {
		read: (search) => {
			const [key, direction, ...rest] = (
				new URLSearchParams(search).get(param) ?? ""
			).split(".");
			const column = columns.find((candidate) => candidate === key);
			const way = DIRECTIONS.find((candidate) => candidate === direction);
			return column && way && rest.length === 0
				? { key: column, direction: way }
				: null;
		},
		write: (search, sort) =>
			withParam(search, param, sort && `${sort.key}.${sort.direction}`),
	};
}
