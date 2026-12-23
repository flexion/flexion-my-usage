// Each key's share of a window, as the pie view reads it. Ported from the forked dashboard's
// percentShare helpers (sumByKey, toPercentShares with maxSlices, Other always last), typed, and
// taking the series rows lib/modelStacks.ts already builds rather than that dashboard's API rows.
import { OTHER_KEY, type SeriesRow } from "./modelStacks";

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
		for (const [key, raw] of Object.entries(row)) {
			if (key === "date") continue;
			const value = Number(raw);
			if (!Number.isFinite(value)) continue;
			sums.set(key, (sums.get(key) ?? 0) + value);
		}
	}
	return sums;
}

/**
 * Turns per-key totals into slices: positive finite keys only, largest first (ties by key, the
 * same order buildModelStacks ranks by), at most `maxSlices` named slices (never fewer than one),
 * the rest summed into one Other slice that sorts last whatever its size. An Other key already in
 * `totals` (buildModelStacks' fold) is that same slice, so it merges with anything folded here.
 *
 * Percents are rounded to a tenth by largest remainder, so they add up to exactly 100 instead of
 * 99.9 or 100.1. Nothing positive gives no slices.
 */
export function toPercentShares(
	totals: Map<string, number>,
	maxSlices: number,
): PercentShare[] {
	const named: [string, number][] = [];
	let other = 0;
	for (const [key, value] of totals) {
		if (!Number.isFinite(value) || value <= 0) continue;
		if (key === OTHER_KEY) other += value;
		else named.push([key, value]);
	}
	named.sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]));
	const kept = named.slice(0, Math.max(1, maxSlices));
	for (const [, value] of named.slice(kept.length)) other += value;

	const slices = other > 0 ? [...kept, [OTHER_KEY, other] as const] : kept;
	const sum = slices.reduce((acc, [, value]) => acc + value, 0);
	if (sum <= 0) return [];

	// Tenths of a percent: floor each, then hand the leftover tenths to the biggest remainders.
	const exact = slices.map(([, value]) => (value / sum) * 1000);
	const tenths = exact.map(Math.floor);
	const leftover = 1000 - tenths.reduce((acc, t) => acc + t, 0);
	const byRemainder = exact
		.map((x, i) => ({ i, rem: x - Math.floor(x) }))
		.sort((a, b) => b.rem - a.rem || a.i - b.i);
	for (const { i } of byRemainder.slice(0, leftover)) {
		tenths[i] = (tenths[i] as number) + 1;
	}

	return slices.map(([key, value], i) => ({
		key,
		value,
		percent: (tenths[i] as number) / 10,
	}));
}
