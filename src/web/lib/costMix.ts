// Where a model's cost goes, by token type (myusage-gow.52): each bucket's tokens over the model's
// priced responses times the model's own rate for it, shared out as percents that add up to
// exactly 100. A family is its versions' parts added up. Plain data in, plain data out: the By
// Model table's bar and the model drawer's list both draw what this returns.
//
// The forked dashboard shared a model's cost out by Anthropic's fixed rate ratios, which is wrong
// for other vendors' models. These use the rates the data route priced each model with (its rate
// card), so a model whose cache reads cost a fortieth of its output reads that way and another
// whose cache reads cost a twelfth reads its own.
import type {
	PricedBuckets,
	PricedTokens,
	RateCard,
	RatesPerMillion,
	TierRatesPerMillion,
	TokenBuckets,
} from "../../usage-payload.js";
import { STACK_COLORS } from "./chartTheme.js";
import { modelKey } from "./modelStacks.js";
import { toPercentShares } from "./percentShare.js";

export type CostPartKey = keyof TokenBuckets;

/** The five parts in the legend's order, with the words and the colour each is drawn in. */
export const COST_PARTS: readonly {
	key: CostPartKey;
	label: string;
	color: string;
}[] = [
	{ key: "input", label: "input", color: STACK_COLORS[0] as string },
	{ key: "cacheRead", label: "cache read", color: STACK_COLORS[1] as string },
	{ key: "cacheWrite", label: "cache write", color: STACK_COLORS[2] as string },
	{ key: "output", label: "output", color: STACK_COLORS[3] as string },
	{ key: "reasoning", label: "reasoning", color: STACK_COLORS[4] as string },
];

export interface CostPart {
	key: CostPartKey;
	label: string;
	color: string;
	/** USD. */
	cost: number;
	/** A percent to one decimal; every part's percent adds up to exactly 100. */
	percent: number;
}

export interface CostMix {
	/** USD: the parts added up, which is the rows' notional cost. */
	total: number;
	/** The parts that cost something, largest first (ties by name). */
	parts: CostPart[];
	/** The text alternative of a drawing of the parts. */
	summary: string;
}

const PER_MILLION = 1_000_000;

/** The buckets `tokens` hold less the tiers' (what was priced at the base rates). */
function baseBuckets(tokens: PricedTokens): PricedBuckets {
	const rest = { ...tokens };
	for (const tier of tokens.tiers ?? []) {
		rest.input -= tier.input;
		rest.output -= tier.output;
		rest.reasoning -= tier.reasoning;
		rest.cacheRead -= tier.cacheRead;
		rest.cacheWrite -= tier.cacheWrite;
		rest.cacheWrite1h = (rest.cacheWrite1h ?? 0) - (tier.cacheWrite1h ?? 0);
	}
	return rest;
}

/**
 * What `rows` cost, by token type: for each row, its priced tokens in `pricedTokens` times its
 * rates in `rates`, summed over the rows. The tokens of responses priced at a long-context tier
 * are billed at that tier's rates and the rest at the base rates (myusage-gow.71). Reasoning is
 * billed at its own rate when the model has one and at the output rate otherwise, as the pricing
 * step bills it. A row with no priced tokens or no rates adds nothing, and null when the rows add
 * up to no cost at all.
 */
export function costMixOf(
	rows: readonly { key: string }[],
	pricedTokens: readonly PricedTokens[],
	rates: readonly RateCard[],
): CostMix | null {
	const tokensOf = new Map(pricedTokens.map((t) => [modelKey(t), t]));
	const ratesOf = new Map(rates.map((card) => [modelKey(card), card.rates]));
	const costs = new Map<CostPartKey, number>();
	const add = (key: CostPartKey, tokens: number, rate: number) => {
		const cost = (tokens * rate) / PER_MILLION;
		if (cost > 0) costs.set(key, (costs.get(key) ?? 0) + cost);
	};
	const addBuckets = (
		tokens: PricedBuckets,
		rate: Omit<RatesPerMillion, "tiers">,
	) => {
		// A bucket with no rate has no priced tokens (its response would be unpriced), so a null
		// rate here only ever multiplies zero.
		add("input", tokens.input, rate.input);
		add("cacheRead", tokens.cacheRead, rate.cacheRead ?? 0);
		// The 1-hour writes at the 1-hour rate when the entry has one; both are the one cache write part.
		const oneHour = tokens.cacheWrite1h ?? 0;
		add("cacheWrite", tokens.cacheWrite - oneHour, rate.cacheWrite ?? 0);
		add("cacheWrite", oneHour, rate.cacheWrite1h ?? rate.cacheWrite ?? 0);
		add("output", tokens.output, rate.output);
		add("reasoning", tokens.reasoning, rate.reasoning ?? rate.output);
	};
	for (const { key } of rows) {
		const tokens = tokensOf.get(key);
		const rate = ratesOf.get(key);
		if (!tokens || !rate) continue;
		addBuckets(baseBuckets(tokens), rate);
		for (const tier of tokens.tiers ?? []) {
			// The rate card holds a tier for every threshold the pricing step applied.
			addBuckets(
				tier,
				(rate.tiers as TierRatesPerMillion[]).find(
					(t) => t.threshold === tier.threshold,
				) as TierRatesPerMillion,
			);
		}
	}
	if (costs.size === 0) return null;
	const parts = toPercentShares(costs).map(({ key, value, percent }) => {
		const part = COST_PARTS.find(
			(p) => p.key === key,
		) as (typeof COST_PARTS)[number];
		return { ...part, cost: value, percent };
	});
	return {
		total: parts.reduce((sum, part) => sum + part.cost, 0),
		parts,
		summary: `Cost by token type: ${parts
			.map((part) => `${part.label} ${part.percent.toFixed(1)}%`)
			.join(", ")}`,
	};
}
