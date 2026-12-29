// A plain-words reading of two Efficiency figures (myusage-gow.35), so the reader need not decide
// whether 62% cache hits or 48k input tokens per response is good or bad. Pure: a figure in, a
// sentence and a tone out. The tone only picks a colour; the sentence carries the meaning.
import type { TrendTone } from "./trend";

/** A cache hit rate at or above this reads as well cached. */
export const WELL_CACHED_RATE = 0.9;
/** At or above this, and under WELL_CACHED_RATE, some input was still re-sent at full price. */
export const WORTH_CHECKING_RATE = 0.7;
/** Average input per response above this (exactly this is not heavy) reads as a heavy context. */
export const HEAVY_INPUT_TOKENS = 20_000;

export interface Reading {
	text: string;
	tone: TrendTone;
}

/** The cache hit rate in words; null for a rate that could not be measured, which has no reading. */
export function cacheHitReading(rate: number | null): Reading | null {
	if (rate === null) return null;
	if (rate >= WELL_CACHED_RATE) {
		return { text: "most input came from the cache", tone: "good" };
	}
	if (rate >= WORTH_CHECKING_RATE) {
		return { text: "some input was re-sent at full price", tone: "neutral" };
	}
	return {
		text: "low: most input was billed at the full rate",
		tone: "alert",
	};
}

/** Average input per response in words; null unless it is heavy. */
export function inputReading(avgInputPerResponse: number): Reading | null {
	if (avgInputPerResponse <= HEAVY_INPUT_TOKENS) return null;
	return {
		text: "heavy: every response carries a large context",
		tone: "alert",
	};
}
