// How the By Model table ranks: by cost, tokens or responses, ported from the forked dashboard's
// By Model view (which ranked its models by a chosen measure). Plain figures in, plain figures
// out, shared by the model rows and the family rows above them.
import type { ModelRow } from "./modelStacks.js";

export type RankMeasure = "cost" | "tokens" | "responses";

/** The figures a model, or a family of models, is ranked on. */
export interface RankFigures {
	notionalCost: number;
	tokens: number;
	responses: number;
}

export function measureValue(
	figures: RankFigures,
	measure: RankMeasure,
): number {
	if (measure === "tokens") return figures.tokens;
	if (measure === "responses") return figures.responses;
	return figures.notionalCost;
}

/** The measure summed over every item. */
export function measureTotal(
	items: RankFigures[],
	measure: RankMeasure,
): number {
	return items.reduce((sum, item) => sum + measureValue(item, measure), 0);
}

/** `part` as a fraction of `whole`; 0 when there is no whole to divide by. */
export function shareOf(part: number, whole: number): number {
	return whole > 0 ? part / whole : 0;
}

/** `part` as a percentage of `whole`, one decimal; "-" when there's no whole to divide by. */
export function sharePct(part: number, whole: number): string {
	return whole > 0 ? `${((part / whole) * 100).toFixed(1)}%` : "-";
}

/**
 * Orders figures largest first on the chosen measure. A tie falls to cost, then tokens, then
 * responses, so models the measure can't tell apart (unpriced ones have a cost of 0) still rank
 * by their volume instead of arbitrarily.
 */
export function compareByMeasure(
	measure: RankMeasure,
): (a: RankFigures, b: RankFigures) => number {
	return (a, b) =>
		measureValue(b, measure) - measureValue(a, measure) ||
		b.notionalCost - a.notionalCost ||
		b.tokens - a.tokens ||
		b.responses - a.responses;
}

/** The models ranked on `measure`, ties by key; the input is left as it was. */
export function rankBy(models: ModelRow[], measure: RankMeasure): ModelRow[] {
	const compare = compareByMeasure(measure);
	return [...models].sort(
		(a, b) => compare(a, b) || a.key.localeCompare(b.key),
	);
}
