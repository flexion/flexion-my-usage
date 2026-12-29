// The model drawer's series (myusage-gow.39): one model's, or a family's, figures for each day of
// the window, and the two readings the drawer prints under its chart.
import type { DayBucket } from "../../usage-payload";
import type { Metric } from "./chartMeasure";

/** One day's figures for a model, or for a family's versions summed. */
export interface ModelDay {
	day: string;
	notionalCost: number;
	tokens: number;
	responses: number;
}

export function modelSeries(_days: DayBucket[], _keys: string[]): ModelDay[] {
	throw new Error("not implemented");
}

export function daysUsed(_series: ModelDay[]): number {
	throw new Error("not implemented");
}

export function heaviestDay(
	_series: ModelDay[],
	_metric: Metric,
): ModelDay | null {
	throw new Error("not implemented");
}
