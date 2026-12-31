// Change against the previous period (myusage-gow.3), for the KPI tiles. The idea is the forked
// dashboard's web/src/lib/trend.js, reimplemented here: a percent change, a noise floor under
// which a move is not a trend, and rising cost as the thing to notice. Plain data in, plain data
// out: no React, so the badge component only draws what these return.

/**
 * A move smaller than this many percent, either way, is flat. Usage jitters from week to week;
 * a badge that flips between up and down on 2% would be noise the reader learns to ignore.
 */
export const NOISE_FLOOR_PCT = 5;

/** Above this many percent a rise prints as a cap: past it the exact figure isn't information. */
const PERCENT_CAP = 999;

/**
 * Under a cent of cost change is rounding, not a trend. (The figure itself prints fractions of a
 * cent when the whole total is under one, but a one-cent move is the smallest worth a badge.)
 */
export const COST_MIN_DELTA = 0.01;

export type TrendDirection = "up" | "down" | "flat" | "new" | "none";

/** How the badge should feel: `alert` is the thing to notice, `good` its opposite. */
export type TrendTone = "alert" | "good" | "neutral";

export interface Trend {
	direction: TrendDirection;
	/** Signed percent change; null when there is no previous figure to divide by. */
	percent: number | null;
	tone: TrendTone;
}

export interface TrendOptions {
	/** True for cost: a rise is the thing to notice, a fall is good news. */
	risingIsBad?: boolean;
	/**
	 * The smallest absolute change that counts, in the figure's own unit. Below it the move is
	 * flat however large it looks in percent ($0.004 against nothing is "new" in name only).
	 */
	minDelta?: number;
}

/**
 * `current` against `previous`, as a percentage of `previous`. Null when `previous` is zero:
 * there is no base to take a percentage of, and calling it Infinity or 100% would claim more
 * than the data says.
 */
export function percentChange(
	current: number,
	previous: number,
): number | null {
	if (previous === 0) return null;
	return ((current - previous) / previous) * 100;
}

function toneOf(direction: TrendDirection, risingIsBad: boolean): TrendTone {
	if (!risingIsBad) return "neutral";
	if (direction === "up" || direction === "new") return "alert";
	if (direction === "down") return "good";
	return "neutral";
}

/** Classifies the move from `previous` to `current`. */
export function trendOf(
	current: number,
	previous: number,
	{ risingIsBad = false, minDelta = 0 }: TrendOptions = {},
): Trend {
	const percent = percentChange(current, previous);
	const result = (direction: TrendDirection): Trend => ({
		direction,
		percent,
		tone: toneOf(direction, risingIsBad),
	});

	if (current === 0 && previous === 0) return result("none");
	if (Math.abs(current - previous) < minDelta) return result("flat");
	if (percent === null) return result("new");
	if (Math.abs(percent) < NOISE_FLOOR_PCT) return result("flat");
	return result(percent > 0 ? "up" : "down");
}

function formatPercent(percent: number): string {
	const abs = Math.abs(percent);
	if (abs > PERCENT_CAP) return `${PERCENT_CAP}%+`;
	// Round to the tenth first, so 9.96 reads as "10%", not "10.0%" beside a plain "10%".
	const tenth = Math.round(abs * 10) / 10;
	return tenth < 10 ? `${tenth.toFixed(1)}%` : `${Math.round(abs)}%`;
}

/**
 * The badge's text and a spoken form of it, or null when there is nothing to show. The arrow
 * and the words carry the direction, so the badge's colour is never the only signal.
 */
export function describeTrend(
	trend: Trend,
): { text: string; words: string } | null {
	switch (trend.direction) {
		case "none":
			return null;
		case "new":
			return { text: "● new", words: "new, nothing before" };
		case "flat":
			return { text: "● flat", words: "flat" };
		case "up":
		case "down": {
			const size = formatPercent(trend.percent as number);
			return trend.direction === "up"
				? { text: `▲ ${size}`, words: `up ${size}` }
				: { text: `▼ ${size}`, words: `down ${size}` };
		}
	}
}

/**
 * The comparison period's name, by its length: "previous 30 days". Today, being part of a day,
 * is compared with the same part of yesterday and says so (myusage-gow.83).
 */
export function previousLabel(days: number, sameTimeOfDay = false): string {
	if (sameTimeOfDay) return "yesterday by the same time";
	return days === 1 ? "previous day" : `previous ${days} days`;
}

/** The spoken comparison: "versus the previous 30 days", "versus yesterday by the same time". */
export function versusPhrase(comparedTo: string): string {
	return comparedTo.startsWith("previous")
		? `versus the ${comparedTo}`
		: `versus ${comparedTo}`;
}
