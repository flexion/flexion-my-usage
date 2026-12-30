// A window's average per completed day (myusage-gow.69), as the Daily chart's solid line says it.
// Today is not a completed day: its usage is still arriving, and counting it would pull the
// average down for as long as the page is open (the hosted dashboard leaves it out too). Plain
// data in, plain data out, with no React or chart library, so it is tested on its own.
import type { DayPoint } from "./chartSummary";

/**
 * The days of `points` that have completed: all of them, unless the window ends on `today`, whose
 * last day is left out. A window that ended before today (a custom range) counts every day.
 */
export function completedDays(points: DayPoint[], today: string): DayPoint[] {
	const last = points[points.length - 1];
	return last !== undefined && last.day === today
		? points.slice(0, -1)
		: points;
}

/**
 * The mean value per completed day, a quiet day counting as zero; null when no day has completed
 * (a window that is only today).
 */
export function periodAverage(
	points: DayPoint[],
	today: string,
): number | null {
	const completed = completedDays(points, today);
	if (completed.length === 0) return null;
	return completed.reduce((sum, p) => sum + p.value, 0) / completed.length;
}

/** The local calendar day of `date` as YYYY-MM-DD, the form a DayBucket's `day` takes. */
export function localDay(date: Date): string {
	const pad = (n: number) => String(n).padStart(2, "0");
	return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}`;
}
