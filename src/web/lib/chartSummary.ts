// The text a chart's reader gets in place of the drawing (myusage-gow.26): a one-sentence summary
// for the chart's accessible name, and the same figures as a table. A chart is bars and slices a
// screen reader can't read; these say what they show. Plain data in, plain data out, like the
// other lib modules, so the sections only hand them over.
import type { DayBucket } from "../../usage-payload";
import type { Metric } from "./chartMeasure";
import type { Distribution } from "./distribution";
import type { SeriesRow } from "./modelStacks";

/** A day and its value under the chart's measure. */
export interface DayPoint {
	day: string;
	value: number;
}

/** Each day's total under `metric`, in window order. */
export function dayPoints(days: DayBucket[], metric: Metric): DayPoint[] {
	return days.map((d) => ({
		day: d.day,
		value: metric === "tokens" ? d.tokens : d.notionalCost,
	}));
}

/** "1 day" or "3 days". */
function dayCount(n: number): string {
	return `${n} ${n === 1 ? "day" : "days"}`;
}

/**
 * What the legend and the summary say of this window's average per completed day, or that there
 * is none: `average` is null for a window with no completed day (only today). The line of the
 * same name is drawn only when there is an average.
 */
export function thisPeriodAverageLabel(
	average: number | null,
	format: (value: number) => string,
): string {
	if (average === null) return "This period avg: no completed day yet";
	return `This period avg ${format(average)}/day`;
}

/**
 * The previous window's daily average as the legend says it ("Prev period avg $12.40/day"): its
 * total over `dayCount`, the days of the window on show (the two windows are the same length).
 * Null when the previous window had none of the measure: there is no line to name.
 */
export function previousAverageLabel(
	previousTotal: number,
	dayCount: number,
	format: (value: number) => string,
): string | null {
	if (previousTotal <= 0) return null;
	return `Prev period avg ${format(previousTotal / dayCount)}/day`;
}

/**
 * What the legend and the summary call Today's previous line ("Yesterday by this time $35.00"):
 * the total of yesterday's responses up to the same clock time, as it is. Not a per-day average,
 * for it is part of one day (myusage-gow.83). Null when there was none of the measure: there is
 * no line to name.
 */
export function yesterdayByThisTimeLabel(
	previousTotal: number,
	format: (value: number) => string,
): string | null {
	if (previousTotal <= 0) return null;
	return `Yesterday by this time ${format(previousTotal)}`;
}

/**
 * The Daily chart in a sentence: its title (and stack, when it has one), the span, the total and
 * the heaviest day (the earliest of equally heavy ones), and what its lines say (`averages`, the
 * labels the legend under the chart carries). `points` is never empty: the
 * chart isn't drawn for an empty window.
 */
export function dailySummary(
	title: string,
	stack: string | null,
	points: DayPoint[],
	format: (value: number) => string,
	averages: string[] = [],
): string {
	const first = (points[0] as DayPoint).day;
	const last = (points[points.length - 1] as DayPoint).day;
	let peak = points[0] as DayPoint;
	let total = 0;
	for (const point of points) {
		total += point.value;
		if (point.value > peak.value) peak = point;
	}
	const span =
		points.length === 1
			? `1 day, ${first}`
			: `${dayCount(points.length)} from ${first} to ${last}`;
	return `${title}${stack ? ` by ${stack}` : ""}, ${span}. Total ${format(total)}, highest day ${peak.day} at ${format(peak.value)}.${averages.map((label) => ` ${label}.`).join("")} The data table below has every figure.`;
}

/**
 * The histogram in a sentence: how many days it counts, the median, mean and p90 day, the heaviest.
 * `counted` completes "days with ..." ("a cost", "usage").
 */
export function distributionSummary(
	title: string,
	dist: Distribution,
	counted: string,
	format: (value: number) => string,
): string {
	return `${title}: a histogram of ${dayCount(dist.activeDays)} with ${counted}, median ${format(dist.median)}, mean ${format(dist.mean)}, p90 ${format(dist.p90)}, heaviest day ${dist.heaviest.day} at ${format(dist.heaviest.value)}. The data table below has every bin.`;
}

/** A table as the chart's text alternative: a header row, and rows whose first cell names them. */
export interface TextTable {
	head: string[];
	rows: string[][];
}

/**
 * The stacked chart's rows as a table: the day, a column per key in `keys` order, and (when
 * `withTotal`) their sum. A key a day has no value for reads as zero, as the bars draw it.
 */
export function seriesTable(
	rows: SeriesRow[],
	keys: string[],
	displayKey: (key: string) => string,
	format: (value: number) => string,
	withTotal: boolean,
): TextTable {
	return {
		head: ["Day", ...keys.map(displayKey), ...(withTotal ? ["Total"] : [])],
		rows: rows.map((row) => {
			const values = keys.map((key) => Number(row[key] ?? 0));
			return [
				String(row.date),
				...values.map(format),
				...(withTotal ? [format(values.reduce((a, b) => a + b, 0))] : []),
			];
		}),
	};
}

/** The histogram's bins as a table: each bin's range (as the axis prints it) and its day count. */
export function binTable(
	ranges: string[],
	counts: number[],
	rangeHead: string,
): TextTable {
	return {
		head: [rangeHead, "Days"],
		rows: ranges.map((range, i) => [range, String(counts[i])]),
	};
}
