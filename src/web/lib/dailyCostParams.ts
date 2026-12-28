// What the Daily Cost card keeps in the page URL's query string, beside the window and the source
// (see useUrlParam): its stack, chart shape and measure, and the day whose detail is open. Plain
// strings in and out, no React: each reader answers the default for a parameter that is missing
// or not one the card knows (an edited link), and each writer drops the parameter for the default
// so the bare address stays bare, and leaves every other parameter as it was.
import { isDay } from "../../usage-window";
import type { Metric } from "./chartMeasure";

export type StackBy = "none" | "model" | "source";
export type ChartShape = "bars" | "pie";

const STACKS: readonly StackBy[] = ["none", "model", "source"];
const SHAPES: readonly ChartShape[] = ["bars", "pie"];
const METRICS: readonly Metric[] = ["cost", "tokens"];

const DEFAULT_STACK: StackBy = "model";
const DEFAULT_SHAPE: ChartShape = "bars";
const DEFAULT_METRIC: Metric = "cost";

function choiceFromSearch<T extends string>(
	search: string,
	param: string,
	allowed: readonly T[],
	fallback: T,
): T {
	const value = new URLSearchParams(search).get(param);
	return allowed.find((choice) => choice === value) ?? fallback;
}

/** `search` with `param` set to `value`, or without it when `value` is null. */
function withParam(
	search: string,
	param: string,
	value: string | null,
): string {
	const params = new URLSearchParams(search);
	if (value === null) params.delete(param);
	else params.set(param, value);
	const next = params.toString();
	return next === "" ? "" : `?${next}`;
}

export function stackFromSearch(search: string): StackBy {
	return choiceFromSearch(search, "stack", STACKS, DEFAULT_STACK);
}

export function stackSearch(search: string, stack: StackBy): string {
	return withParam(search, "stack", stack === DEFAULT_STACK ? null : stack);
}

export function shapeFromSearch(search: string): ChartShape {
	return choiceFromSearch(search, "shape", SHAPES, DEFAULT_SHAPE);
}

export function shapeSearch(search: string, shape: ChartShape): string {
	return withParam(search, "shape", shape === DEFAULT_SHAPE ? null : shape);
}

export function metricFromSearch(search: string): Metric {
	return choiceFromSearch(search, "metric", METRICS, DEFAULT_METRIC);
}

export function metricSearch(search: string, metric: Metric): string {
	return withParam(search, "metric", metric === DEFAULT_METRIC ? null : metric);
}

/** The open day: a real YYYY-MM-DD, else null (nothing open). */
export function dayFromSearch(search: string): string | null {
	const value = new URLSearchParams(search).get("day");
	return isDay(value) ? value : null;
}

export function daySearch(search: string, day: string | null): string {
	return withParam(search, "day", day);
}
