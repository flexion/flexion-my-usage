// The model drawer's series (myusage-gow.39): one model's, or a family's, figures for each day of
// the window, and the two readings the drawer prints under its chart.
import type { DayBucket } from "../../usage-payload";
import type { Metric } from "./chartMeasure";
import { modelKey } from "./modelStacks";

/** One day's figures for a model, or for a family's versions summed. */
export interface ModelDay {
	day: string;
	notionalCost: number;
	tokens: number;
	responses: number;
}

/**
 * The figures of the models under `keys` (one model's key, or a family's versions') on each of
 * `days`, summed, in window order. A day none of them has an entry on reads as zeros.
 */
export function modelSeries(days: DayBucket[], keys: string[]): ModelDay[] {
	const wanted = new Set(keys);
	return days.map((day) => {
		const point: ModelDay = {
			day: day.day,
			notionalCost: 0,
			tokens: 0,
			responses: 0,
		};
		// The day's models are found by their own key, not by the record's: the data route keys the
		// record by its own grouping, which only has to be unique.
		for (const totals of Object.values(day.byModel)) {
			if (wanted.has(modelKey(totals))) {
				point.notionalCost += totals.notionalCost;
				point.tokens += totals.tokens;
				point.responses += totals.responses;
			}
		}
		return point;
	});
}

/** How many of the series' days had a response. */
export function daysUsed(series: ModelDay[]): number {
	return series.filter((point) => point.responses > 0).length;
}

/**
 * The day with the most of `metric` (the earliest of equally heavy days), or null when the
 * measure is zero on every day, as cost is for a model no rate covers.
 */
export function heaviestDay(
	series: ModelDay[],
	metric: Metric,
): ModelDay | null {
	let heaviest: ModelDay | null = null;
	let most = 0;
	for (const point of series) {
		const value = metricValue(point, metric);
		if (value > most) {
			heaviest = point;
			most = value;
		}
	}
	return heaviest;
}

/** A day's figure under `metric`. */
export function metricValue(point: ModelDay, metric: Metric): number {
	return metric === "tokens" ? point.tokens : point.notionalCost;
}
