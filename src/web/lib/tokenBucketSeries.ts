// Per-day token buckets as chart rows, after the forked dashboard's tokenBucketSeries: in Tokens
// mode the Total chart stacks each day's input, output, cache read, cache write and reasoning
// instead of drawing one bar for their sum.
import type { DayBucket, TokenBuckets } from "../../usage-payload";
import type { SeriesRow } from "./modelStacks";

/** Stacking order, bottom to top. Their sum is the day's token total. */
export const TOKEN_BUCKET_KEYS = [
	"input",
	"output",
	"cacheRead",
	"cacheWrite",
	"reasoning",
] as const satisfies readonly (keyof TokenBuckets)[];

export type TokenBucketKey = (typeof TOKEN_BUCKET_KEYS)[number];

const LABELS: Record<TokenBucketKey, string> = {
	input: "Input",
	output: "Output",
	cacheRead: "Cache read",
	cacheWrite: "Cache write",
	reasoning: "Reasoning",
};

/** A bucket's name for the legend and tooltip; a key that is not a bucket reads as itself. */
export function tokenBucketLabel(key: string): string {
	return LABELS[key as TokenBucketKey] ?? key;
}

/** One row per day, a column per bucket - quiet days are all zeros. */
export function tokenBucketRows(days: DayBucket[]): SeriesRow[] {
	return days.map((day) => ({
		date: day.day,
		...day.tokenBuckets,
	}));
}

/**
 * The buckets with tokens anywhere in `rows`, in stacking order: a source that reports no
 * reasoning (or no cache) leaves that bucket out of the stack and the legend instead of
 * drawing a series of zeros.
 */
export function activeTokenBuckets(rows: SeriesRow[]): TokenBucketKey[] {
	return TOKEN_BUCKET_KEYS.filter((key) =>
		rows.some((row) => Number(row[key]) > 0),
	);
}
