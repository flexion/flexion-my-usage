// Each key's share of a window, as the pie view reads it. Ported from the forked dashboard's
// percentShare helpers (sumByKey, toPercentShares, Other always last), typed, and
// taking the series rows lib/modelStacks.ts already builds rather than that dashboard's API rows.
import { OTHER_KEY, type SeriesRow } from "./modelStacks.js";

/** One slice: its key, its window total, and its share of all the slices' totals. */
export interface PercentShare {
	key: string;
	value: number;
	/** In tenths of a percent; every slice's percent adds up to exactly 100. */
	percent: number;
}

/** Each key's column summed over every row (every day); the date column isn't a series. */
export function sumByKey(rows: SeriesRow[]): Map<string, number> {
	const sums = new Map<string, number>();
	for (const row of rows) {
		for (const [key, value] of Object.entries(row)) {
			if (key === "date") continue;
			sums.set(key, (sums.get(key) ?? 0) + Number(value));
		}
	}
	return sums;
}

/**
 * Turns per-key totals into slices: largest first (ties by key, the same order buildModelStacks
 * ranks by), with an Other key already in `totals` (buildModelStacks' fold) passed through as the
 * last slice whatever its size. The totals are buildModelStacks' rows summed, so they are already
 * capped, positive and finite.
 *
 * Percents are rounded to a tenth by largest remainder, so they add up to exactly 100 instead of
 * 99.9 or 100.1. No totals gives no slices.
 */
export function toPercentShares(totals: Map<string, number>): PercentShare[] {
	const slices = [...totals]
		.filter(([key]) => key !== OTHER_KEY)
		.sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]));
	const other = totals.get(OTHER_KEY);
	if (other !== undefined) slices.push([OTHER_KEY, other]);
	const sum = slices.reduce((acc, [, value]) => acc + value, 0);

	// Tenths of a percent: floor each, then hand the leftover tenths to the biggest remainders.
	const exact = slices.map(([, value]) => (value / sum) * 1000);
	const tenths = exact.map(Math.floor);
	const leftover = 1000 - tenths.reduce((acc, t) => acc + t, 0);
	const byRemainder = exact
		.map((x, i) => ({ i, rem: x - Math.floor(x) }))
		.sort((a, b) => b.rem - a.rem);
	for (const { i } of byRemainder.slice(0, leftover)) {
		tenths[i] = (tenths[i] as number) + 1;
	}

	return slices.map(([key, value], i) => ({
		key,
		value,
		percent: (tenths[i] as number) / 10,
	}));
}
