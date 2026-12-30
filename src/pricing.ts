import { type Resolution, resolveRates } from "./pricing-match.js";
import {
	applyOverride,
	loadPriceOverrides,
	overrideKey,
	type PriceOverrides,
} from "./pricing-overrides.js";
import {
	describeError,
	type LoadOptions,
	loadPriceTable,
	type ModelRates,
	type PriceTable,
	type RateTier,
	resolveOptionsCacheDir,
	type Warn,
} from "./pricing-table.js";
import type { NormalizedUsageRow } from "./sources/types.js";
import type { RateCard, RatesPerMillion } from "./usage-payload.js";

/**
 * The exact text to show beside a cost that came from the first-party fallback (see
 * `PricedRow.priceLabel`). A string literal type on purpose: consumers compare against this
 * constant instead of matching on prose.
 */
export const FIRST_PARTY_FALLBACK_LABEL = "notional at first-party list price";

export interface PricedRow extends NormalizedUsageRow {
	/** Notional cost in USD; 0 when the model is unpriced (see `unpriced`). */
	notionalCost: number;
	/** True when no published rate was found for (provider, model). */
	unpriced: boolean;
	/**
	 * Set only when the row's provider has no explicit pricing rule and the cost is the model
	 * maker's list price found by model id. That figure is approximate: it can be off by 10
	 * percent or more where a gateway adds markup or uses regional or discounted price lists.
	 * Absent on rows priced through their own provider's rule and on unpriced rows.
	 */
	priceLabel?: typeof FIRST_PARTY_FALLBACK_LABEL;
	/**
	 * Set (to true) only when the person's local `price-overrides.json` supplied the rates, or
	 * some of them, that priced this row. Absent otherwise, and never set on an unpriced row.
	 */
	overridden?: true;
	/**
	 * Set only when the row was priced at a long-context tier: the tier's threshold, in tokens. Its
	 * input, cache-read and cache-write tokens add up to more than that, so every token of it cost
	 * the tier's rates (myusage-gow.71). Absent on a row priced at the base rates.
	 */
	longContextThreshold?: number;
	/**
	 * The rates this row's model was priced with and where they came from (myusage-gow.51). Every
	 * row of a model holds the same record, so a year of rows costs one pointer each. Priced or
	 * not: an unpriced model's card has no rates.
	 */
	rateCard: RateCard;
}

export interface PriceOptions extends LoadOptions {
	/** Receives warnings (one short line each); defaults to writing them to stderr. */
	warn?: Warn;
}

const defaultWarn: Warn = (message) => {
	process.stderr.write(`${message}\n`);
};

/**
 * Wraps a warn function so it can never make `price()` reject: a caller-injected warn can
 * throw, and the default warn can raise EPIPE when stderr is a closed pipe. Warning delivery
 * is best-effort and must never take priority over returning priced rows.
 */
function safeWarn(warn: Warn): Warn {
	return (message) => {
		try {
			warn(message);
		} catch {
			// Best-effort: a broken warning channel must not crash pricing.
		}
	};
}

const PER_MILLION = 1_000_000;

/** USD per token as USD per million tokens, without the float noise of the multiplication (3e-7 x 1e6). */
function perMillion(rate: number): number {
	return Number((rate * PER_MILLION).toPrecision(12));
}

function perMillionOrNull(rate: number | undefined): number | null {
	return rate === undefined ? null : perMillion(rate);
}

/** `rates` as USD per million tokens; its tiers are not part of them. */
function perMillionRates(rates: ModelRates): RatesPerMillion {
	return {
		input: perMillion(rates.input),
		output: perMillion(rates.output),
		cacheRead: perMillionOrNull(rates.cacheRead),
		cacheWrite: perMillionOrNull(rates.cacheWrite),
		reasoning: perMillionOrNull(rates.reasoning),
		...(rates.cacheWrite1h === undefined
			? {}
			: { cacheWrite1h: perMillion(rates.cacheWrite1h) }),
	};
}

/** What the page shows of a model's resolution: its rates per million tokens and where they came from. */
function rateCardOf(
	provider: string,
	model: string,
	resolution: Resolution | undefined,
): RateCard {
	if (!resolution?.ok) {
		return {
			provider,
			model,
			rates: null,
			tableKey: null,
			listPrice: false,
			overridden: false,
		};
	}
	const { rates } = resolution;
	return {
		provider,
		model,
		rates: {
			...perMillionRates(rates),
			...(rates.tiers === undefined
				? {}
				: {
						tiers: rates.tiers.map((tier) => ({
							threshold: tier.threshold,
							...perMillionRates(ratesAt(rates, tier)),
						})),
					}),
		},
		tableKey: resolution.tableKey,
		listPrice: resolution.fallback,
		overridden: resolution.overridden === true,
	};
}

/** `rates` with the tier's rates in place of the base ones; a rate the tier lacks stays the base rate. */
function ratesAt(rates: ModelRates, tier: RateTier): ModelRates {
	const { threshold: _threshold, ...tierRates } = tier;
	return { ...rates, ...tierRates };
}

/**
 * The tier that prices a response: the one with the largest threshold its input side (input,
 * cache-read and cache-write tokens, output left out) is above. A side of exactly the threshold
 * is not above it.
 */
function tierOf(
	tokens: NormalizedUsageRow["tokens"],
	rates: ModelRates,
): RateTier | undefined {
	const side =
		count(tokens.input) + count(tokens.cacheRead) + count(tokens.cacheWrite);
	return rates.tiers?.findLast((tier) => side > tier.threshold);
}

/** Token counts are untrusted numbers: anything non-finite or negative counts as zero. */
function count(tokens: number): number {
	return Number.isFinite(tokens) && tokens > 0 ? tokens : 0;
}

/**
 * How many of a row's cache-write tokens were written to the 1-hour cache: its count, never above
 * the cache-write total. Zero for a row that has none, which is every Codex and opencode row.
 * The Claude Code reader already caps its count (the contract in sources/types.ts); this cap is on
 * purpose too, the same guard `count` gives the other buckets, so that the cost here and the cost
 * parts the page draws from the aggregated counts cannot disagree whatever a source hands over.
 */
export function cacheWrite1hOf(tokens: NormalizedUsageRow["tokens"]): number {
	return Math.min(count(tokens.cacheWrite1h ?? 0), count(tokens.cacheWrite));
}

/** Cost of one bucket, or undefined when it has tokens but the table has no rate for it. */
function bucketCost(
	tokens: number,
	rate: number | undefined,
): number | undefined {
	const n = count(tokens);
	if (n === 0) return 0;
	return rate === undefined ? undefined : n * rate;
}

/**
 * Notional cost for one row, or undefined when a bucket that has tokens has no published rate
 * (the row is then flagged unpriced rather than silently under-costed).
 *
 * The buckets are disjoint, as opencode stores them (session.ts getUsage): `input` already
 * excludes cache-read and cache-write tokens, and `output` already excludes reasoning tokens.
 * Each token is therefore billed exactly once. Reasoning uses the entry's dedicated
 * `output_cost_per_reasoning_token` when it has one and the output rate otherwise, which is
 * how both LiteLLM and opencode bill it.
 *
 * Caveat: opencode releases before v1.3.16 (fix landed 2026-04-04) stored `output` INCLUDING
 * reasoning tokens, so their rows overlap the reasoning bucket. Reading those rows correctly
 * is the source adapter's job; this function trusts the disjoint-bucket contract.
 */
function notionalCost(
	tokens: NormalizedUsageRow["tokens"],
	rates: ModelRates,
): number | undefined {
	// The 1-hour writes cost the entry's 1-hour rate when it has one, and the cache-write rate
	// when it has none; the rest of the writes cost the cache-write rate.
	const oneHour = cacheWrite1hOf(tokens);
	const parts = [
		bucketCost(tokens.input, rates.input),
		bucketCost(tokens.output, rates.output),
		bucketCost(tokens.reasoning, rates.reasoning ?? rates.output),
		bucketCost(tokens.cacheRead, rates.cacheRead),
		bucketCost(count(tokens.cacheWrite) - oneHour, rates.cacheWrite),
		bucketCost(oneHour, rates.cacheWrite1h ?? rates.cacheWrite),
	];
	let total = 0;
	for (const part of parts) {
		if (part === undefined) return undefined;
		total += part;
	}
	return total;
}

/**
 * Notional cost = token buckets x published per-model rates from the LiteLLM price table,
 * with cache-read and cache-write priced at their own rates (a Claude Code response's 1-hour
 * cache writes at the entry's 1-hour rate when it has one). A response whose input, cache-read
 * and cache-write tokens add up to more than a long-context threshold of the entry is priced, all
 * its tokens, at that tier's rates (myusage-gow.71). The table is fetched once and
 * cached; with a usable cache this makes no network call. Rows whose model has no published
 * rate keep their tokens, cost 0 and are flagged `unpriced`.
 *
 * A row from a provider with no explicit rule (a gateway, subscription plan or custom
 * endpoint) is priced at the model maker's list price when its bare model id matches exactly
 * one first-party rate set, and carries `priceLabel`; see `resolveRates` for the rules and the
 * accuracy limit. Every provider can therefore be priced, so any row needs the table.
 *
 * A local `price-overrides.json` in the cache folder wins over the table (see
 * pricing-overrides.ts): the rates it gives replace the table's, the rest merge in from the
 * table, and the row is flagged `overridden`. It can price a model the table lacks, even
 * with no table at all. A bad file is reported through `warn` and ignored.
 */
export async function price(
	rows: NormalizedUsageRow[],
	options: PriceOptions = {},
): Promise<PricedRow[]> {
	if (rows.length === 0) return [];
	const warn = safeWarn(options.warn ?? defaultWarn);
	return pricedWith(rows, await tryLoadTable(options, warn), options, warn);
}

/** The price table, or undefined; never throws (loadPriceTable reports its own failures). */
async function tryLoadTable(
	options: LoadOptions,
	warn: Warn,
): Promise<PriceTable | undefined> {
	try {
		return await loadPriceTable(options, warn);
	} catch (error) {
		// loadPriceTable reports its own failures; this is the never-throw backstop.
		warn(
			`my-usage: price table unavailable (${describeError(error)}); rows will show as unpriced`,
		);
		return undefined;
	}
}

/** `rows` priced against `table` (when there is one) and the local overrides file. */
async function pricedWith(
	rows: NormalizedUsageRow[],
	table: PriceTable | undefined,
	options: LoadOptions,
	warn: Warn,
): Promise<PricedRow[]> {
	let overrides: PriceOverrides = new Map();
	try {
		overrides = await loadPriceOverrides(resolveOptionsCacheDir(options), warn);
	} catch {
		// Never-throw backstop, silent on purpose: the one way in is an option that throws when
		// read (the cache folder), which loadPriceTable above has already reported.
	}

	// Per model, once: its resolution and the rate card every one of its rows shares.
	const byModel = new Map<
		string,
		{ resolution: Resolution | undefined; rateCard: RateCard }
	>();
	return rows.map((row) => {
		const id = `${row.provider}\u0000${row.model}`;
		let found = byModel.get(id);
		if (found === undefined) {
			const resolution = applyOverride(
				table && resolveRates(table, row.provider, row.model),
				overrides.get(overrideKey(row.provider, row.model)),
				row.provider,
			);
			found = {
				resolution,
				rateCard: rateCardOf(row.provider, row.model, resolution),
			};
			byModel.set(id, found);
		}
		const { resolution, rateCard } = found;
		const unpriced = { ...row, notionalCost: 0, unpriced: true, rateCard };
		if (!resolution?.ok) return unpriced;
		const tier = tierOf(row.tokens, resolution.rates);
		const cost = notionalCost(
			row.tokens,
			tier ? ratesAt(resolution.rates, tier) : resolution.rates,
		);
		if (cost === undefined) return unpriced;
		const priced = {
			...row,
			notionalCost: cost,
			unpriced: false,
			rateCard,
			...(tier && { longContextThreshold: tier.threshold }),
		};
		if (resolution.overridden) return { ...priced, overridden: true as const };
		return resolution.fallback
			? { ...priced, priceLabel: FIRST_PARTY_FALLBACK_LABEL }
			: priced;
	});
}

const silent: Warn = () => {};

/**
 * Pricing for a run that looks at the sources more than once (the page's change check re-reads
 * them every minute): the first pass loads the price table the way `price` does, and every later
 * pass prices with that same table and never goes to the network - not for a refresh, not for an
 * old cache, not for a table that could not be had the first time. A later pass with no table
 * from the first one (nothing to price then, or no table to be had) looks only at the cache file,
 * whatever its age. Later passes say nothing on stderr: the first one already did.
 */
export function createPricer(base: PriceOptions = {}): {
	price(
		rows: NormalizedUsageRow[],
		options?: PriceOptions,
	): Promise<PricedRow[]>;
	priceAgain(rows: NormalizedUsageRow[]): Promise<PricedRow[]>;
} {
	let table: PriceTable | undefined;
	return {
		async price(rows, options = {}) {
			if (rows.length === 0) return [];
			const given = { ...base, ...options };
			const warn = safeWarn(given.warn ?? defaultWarn);
			table = await tryLoadTable(given, warn);
			return pricedWith(rows, table, given, warn);
		},
		async priceAgain(rows) {
			table ??= await tryLoadTable({ ...base, offline: true }, silent);
			return pricedWith(rows, table, base, silent);
		},
	};
}
