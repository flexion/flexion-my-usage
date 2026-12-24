// Plan value (myusage-gow.23): the window's notional cost against what the person's subscription
// costs for the same stretch of days, as a multiple ("4.2x the plan"). The idea is the forked
// dashboard's web/src/lib/valueMeasures.jsx, reimplemented here. Plain data in, plain data out.

/**
 * A month for proration: 30 days, so the default 30-day window is exactly one month's price.
 * (A calendar month would make the same window cost a different share of the price in February.)
 */
export const DAYS_PER_MONTH = 30;

export interface PlanValue {
	/** The monthly price scaled to the window's length. */
	proratedPrice: number;
	/** `notionalCost` over `proratedPrice`. */
	multiple: number;
}

/**
 * The window's value against the plan, or null when there is nothing to compare: no price
 * entered (the tile is then not shown), a price of zero or less, or a window of no days.
 */
export function planValue(
	notionalCost: number,
	monthlyPrice: number | null,
	days: number,
): PlanValue | null {
	if (monthlyPrice === null) return null;
	const proratedPrice = (monthlyPrice * days) / DAYS_PER_MONTH;
	if (proratedPrice <= 0) return null;
	return { proratedPrice, multiple: notionalCost / proratedPrice };
}

/** A multiple to one decimal: "4.2x". */
export function formatMultiple(multiple: number): string {
	return `${multiple.toFixed(1)}x`;
}
