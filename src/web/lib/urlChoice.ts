// Reading and writing one choice in the page URL's query string, shared by every card that keeps a
// toggle there (the Daily Cost card's, By Model's rank, the Distribution measure). Plain strings in
// and out, no React: a reader answers the default for a parameter that is missing or not one the
// card knows (an edited link), and a writer drops the parameter for the default so the bare
// address stays bare, and leaves every other parameter as it was. useUrlParam pairs a reader with
// a writer.
import type { Metric } from "./chartMeasure";
import type { RankMeasure } from "./modelRanking";

/** The value of `param` when it is one of `allowed`, else `fallback`. */
export function choiceFromSearch<T extends string>(
	search: string,
	param: string,
	allowed: readonly T[],
	fallback: T,
): T {
	const value = new URLSearchParams(search).get(param);
	return allowed.find((choice) => choice === value) ?? fallback;
}

/** `search` with `param` set to `value`, or without it when `value` is null. */
export function withParam(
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

const RANKS: readonly RankMeasure[] = ["cost", "tokens", "responses"];
const DISTS: readonly Metric[] = ["cost", "tokens"];

const DEFAULT_RANK: RankMeasure = "cost";
const DEFAULT_DIST: Metric = "cost";

/** The measure the By Model table is ranked by (`rank`). */
export function rankFromSearch(search: string): RankMeasure {
	return choiceFromSearch(search, "rank", RANKS, DEFAULT_RANK);
}

export function rankSearch(search: string, rank: RankMeasure): string {
	return withParam(search, "rank", rank === DEFAULT_RANK ? null : rank);
}

/** The measure the Distribution histogram bins (`dist`). */
export function distFromSearch(search: string): Metric {
	return choiceFromSearch(search, "dist", DISTS, DEFAULT_DIST);
}

export function distSearch(search: string, dist: Metric): string {
	return withParam(search, "dist", dist === DEFAULT_DIST ? null : dist);
}
