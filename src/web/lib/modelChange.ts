// What the By Model table's "vs previous" column compares (myusage-gow.40): each model's, and each
// family's, figures in the previous window, set against this window's in the measure the table is
// ranked by. The verdict is the KPI tiles' own (lib/trend.ts), so a model reads up, down, flat or
// new by the same rules the Notional Cost, Responses and Total Tokens tiles use. Plain data in,
// plain data out: no React.
import type { PreviousModelTotals } from "../../usage-payload";
import { familyOf } from "./modelFamily";
import {
	measureValue,
	type RankFigures,
	type RankMeasure,
} from "./modelRanking";
import { modelKey } from "./modelStacks";
import { COST_MIN_DELTA, type Trend, trendOf } from "./trend";

const NOTHING: RankFigures = { notionalCost: 0, tokens: 0, responses: 0 };

function sum(rows: PreviousModelTotals[]): RankFigures {
	return rows.reduce<RankFigures>(
		(total, row) => ({
			notionalCost: total.notionalCost + row.notionalCost,
			tokens: total.tokens + row.tokens,
			responses: total.responses + row.responses,
		}),
		NOTHING,
	);
}

/** One model's figures in the previous window, by its key (provider and model); nothing if unused. */
export function previousOfModel(
	previous: PreviousModelTotals[],
	key: string,
): RankFigures {
	return sum(previous.filter((row) => modelKey(row) === key));
}

/**
 * A family's figures in the previous window: every version it used then summed, including any
 * the current window no longer lists, so a family compares like with like across both windows.
 */
export function previousOfFamily(
	previous: PreviousModelTotals[],
	family: string,
): RankFigures {
	return sum(previous.filter((row) => familyOf(row.model) === family));
}

/**
 * `current` against `previous` in `measure`. Cost follows the Notional Cost tile (rising is the
 * thing to notice; under a cent is flat); tokens and responses follow their tiles, which flag
 * nothing.
 */
export function changeOf(
	current: RankFigures,
	previous: RankFigures,
	measure: RankMeasure,
): Trend {
	return trendOf(
		measureValue(current, measure),
		measureValue(previous, measure),
		measure === "cost" ? { risingIsBad: true, minDelta: COST_MIN_DELTA } : {},
	);
}
