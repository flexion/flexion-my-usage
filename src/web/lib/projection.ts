// Month-to-date projection (myusage-gow.31): where the month lands at the current pace. Plain data
// in, plain data out; the page works it out from the days it already holds.
import type { DayBucket } from "../../usage-payload";
import type { WindowSelection } from "../../usage-window";

export interface MonthProjection {
	/** What the month has cost so far. */
	costSoFar: number;
	/** Days since the 1st, today included. */
	elapsedDays: number;
	/** Days in the calendar month. */
	daysInMonth: number;
	/** Days after today. */
	daysLeft: number;
	/** `costSoFar` x (`daysInMonth` / `elapsedDays`): the cost so far, exactly, on the month's last day. */
	projected: number;
}

/**
 * Where the month ends up at the current pace, or null for any window but Month to date (a custom
 * range that starts on the 1st included) and while the month has no cost. `days` is every day of
 * the window, the 1st first, so its length is the days elapsed; the month is the one the first day
 * with a cost falls in, which is every day's.
 */
export function monthProjection(
	window: WindowSelection,
	days: DayBucket[],
): MonthProjection | null {
	if (window !== "mtd") return null;
	const costly = days.find((day) => day.notionalCost > 0);
	if (costly === undefined) return null;
	// Day 0 of the next month is the last of this one (a 1-based month is the next one's 0-based).
	const year = Number(costly.day.slice(0, 4));
	const month = Number(costly.day.slice(5, 7));
	const daysInMonth = new Date(year, month, 0).getDate();
	const costSoFar = days.reduce((total, day) => total + day.notionalCost, 0);
	return {
		costSoFar,
		elapsedDays: days.length,
		daysInMonth,
		daysLeft: daysInMonth - days.length,
		// The ratio first: on the last day it is exactly 1, so the projection is exactly the cost so
		// far (cost / days x days can land a rounding error off it, and a cent off on screen).
		projected: costSoFar * (daysInMonth / days.length),
	};
}
