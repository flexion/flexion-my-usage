// Local price overrides: a JSON file the person keeps beside the cached LiteLLM table, for
// models the table lacks (rows that would otherwise show as unpriced) or misprices.
//
// The file is `price-overrides.json` in the same cache folder as the table, and looks like
//
//   { "anthropic/claude-sonnet-4-5": { "input": 3, "output": 15, "cacheRead": 0.3, "cacheWrite": 3.75 } }
//
// Keys are `<provider>/<model>`, split at the FIRST slash: the provider is the row's provider
// id, as pricing-match.ts keys its provider rules (a model id may itself contain slashes), and
// the model is the row's model id, matched exactly. Like pricing-match.ts, nothing is rewritten
// or guessed: no prefix stripping, no aliases. Rates are USD per MILLION tokens, the way price
// pages quote them; they are converted to the per-token rates the table uses.
//
// An override wins over the table for every rate it gives; a rate it leaves out comes from the
// table's entry for that row (the one pricing-match.ts resolves). A rate it gives applies at every
// size of response: the table's long-context tier rates for that bucket are dropped, while the
// tier rates for the buckets it leaves out stay. Without a table entry the
// override must give both `input` and `output`, or it cannot price the row and is not applied.
//
// A file that is unreadable or malformed anywhere is reported on stderr and ignored as a whole:
// a half-applied file would price some rows by a typo'd entry and others not, which is worse
// than the plain table.
import { readFile } from "node:fs/promises";
import { join } from "node:path";
import type { Resolution } from "./pricing-match.js";
import {
	describeError,
	type ModelRates,
	type RateTier,
	type Warn,
} from "./pricing-table.js";

export const OVERRIDES_FILE_NAME = "price-overrides.json";

/** An override entry's rates in USD per token; each is present only when the file gave it. */
export interface RateOverride {
	input?: number;
	output?: number;
	cacheRead?: number;
	cacheWrite?: number;
}

/** Overrides by `provider\0model`, the same group key aggregate.ts uses for a series. */
export type PriceOverrides = ReadonlyMap<string, RateOverride>;

export type ParsedOverrides =
	{ ok: true; overrides: PriceOverrides } | { ok: false; reason: string };

const RATE_FIELDS = ["input", "output", "cacheRead", "cacheWrite"] as const;

/**
 * A per-million rate above this is a rate in the wrong unit (a per-token rate scaled up by a
 * million twice, say), not a price. A per-token rate pasted where per-million is expected goes
 * the other way: it is far too small, and no ceiling can catch that.
 */
const MAX_RATE_PER_MILLION = 1_000_000;

const PER_MILLION = 1_000_000;

/** Every rate a priced row can use; the file sets all of them but `reasoning`. */
const TABLE_RATES = [
	"input",
	"output",
	"cacheRead",
	"cacheWrite",
	"cacheWrite1h",
	"reasoning",
] as const;
type TableRate = (typeof TABLE_RATES)[number];

export function overrideKey(provider: string, model: string): string {
	return `${provider}\u0000${model}`;
}

function isRecord(value: unknown): value is Record<string, unknown> {
	return typeof value === "object" && value !== null && !Array.isArray(value);
}

function parseEntry(
	key: string,
	value: unknown,
): { ok: true; rates: RateOverride } | { ok: false; reason: string } {
	// Quoted once, so every reason below keeps a key with control characters on one line.
	const quoted = JSON.stringify(key);
	if (!isRecord(value))
		return { ok: false, reason: `${quoted} must be an object` };
	for (const field of Object.keys(value)) {
		if (!(RATE_FIELDS as readonly string[]).includes(field)) {
			return {
				ok: false,
				reason: `${quoted} has an unknown field ${JSON.stringify(field)}`,
			};
		}
	}
	const rates: RateOverride = {};
	for (const field of RATE_FIELDS) {
		const rate = value[field];
		if (rate === undefined) continue;
		// NaN fails >= 0 and Infinity fails <= the ceiling, so no separate finite check.
		if (
			typeof rate !== "number" ||
			!(rate >= 0 && rate <= MAX_RATE_PER_MILLION)
		) {
			return {
				ok: false,
				reason: `${quoted}.${field} must be a number of USD per million tokens, 0 to ${MAX_RATE_PER_MILLION}`,
			};
		}
		rates[field] = rate / PER_MILLION;
	}
	if (Object.keys(rates).length === 0) {
		return { ok: false, reason: `${quoted} sets no rate` };
	}
	return { ok: true, rates };
}

/** Parses the file's text. Pure and total: every problem comes back as a `reason`, never a throw. */
function parsePriceOverrides(text: string): ParsedOverrides {
	let raw: unknown;
	try {
		// Windows PowerShell's `>` and `Out-File` write a leading byte order mark, which JSON.parse rejects.
		raw = JSON.parse(text.startsWith("\uFEFF") ? text.slice(1) : text);
	} catch {
		return { ok: false, reason: "not valid JSON" };
	}
	if (!isRecord(raw)) {
		return {
			ok: false,
			reason: "must be a JSON object keyed by provider/model",
		};
	}
	const overrides = new Map<string, RateOverride>();
	for (const [key, value] of Object.entries(raw)) {
		const slash = key.indexOf("/");
		if (slash <= 0 || slash === key.length - 1) {
			return {
				ok: false,
				reason: `${JSON.stringify(key)} is not a "provider/model" key`,
			};
		}
		const entry = parseEntry(key, value);
		if (!entry.ok) return entry;
		overrides.set(
			overrideKey(key.slice(0, slash), key.slice(slash + 1)),
			entry.rates,
		);
	}
	return { ok: true, overrides };
}

/**
 * Reads `price-overrides.json` from `cacheDir`. No file is the normal case and says nothing;
 * a file that cannot be read or parsed is reported through `warn` and yields no overrides.
 * Never throws.
 */
export async function loadPriceOverrides(
	cacheDir: string,
	warn: Warn,
): Promise<PriceOverrides> {
	const path = join(cacheDir, OVERRIDES_FILE_NAME);
	let text: string;
	try {
		text = await readFile(path, "utf8");
	} catch (error) {
		// ENOTDIR: the cache folder's own path is a file; the table's load reports that.
		if (
			isRecord(error) &&
			(error.code === "ENOENT" || error.code === "ENOTDIR")
		)
			return new Map();
		warn(
			`my-usage: ignoring price overrides ${path} (could not read it: ${describeError(error)})`,
		);
		return new Map();
	}
	const parsed = parsePriceOverrides(text);
	if (parsed.ok) return parsed.overrides;
	warn(`my-usage: ignoring price overrides ${path} (${parsed.reason})`);
	return new Map();
}

/** The table's `tiers` without the rates `given` replaces (they apply at every size); a tier left empty goes too. */
function tiersWithout(
	tiers: RateTier[] | undefined,
	given: RateOverride,
): RateTier[] {
	return (tiers ?? []).flatMap(({ threshold, ...rates }) => {
		for (const field of RATE_FIELDS) {
			if (given[field] !== undefined) delete rates[field];
		}
		// As for the base rates, one cache-write rate covers the 1-hour writes too.
		if (given.cacheWrite !== undefined) delete rates.cacheWrite1h;
		return Object.keys(rates).length > 0 ? [{ threshold, ...rates }] : [];
	});
}

/**
 * The resolution to price a row with once its override, if any, is applied. An override's
 * rates win; the rest come from the table's resolution when it has one. A row the override
 * cannot fully price (no input or output from either side) keeps the table's resolution.
 */
export function applyOverride(
	resolution: Resolution | undefined,
	override: RateOverride | undefined,
	provider: string,
): Resolution | undefined {
	if (!override) return resolution;
	const base = resolution?.ok ? resolution : undefined;
	const input = override.input ?? base?.rates.input;
	const output = override.output ?? base?.rates.output;
	if (input === undefined || output === undefined) return resolution;
	// Spread the table's entry first so a rate the override leaves out (including the reasoning
	// rate, which the file cannot set) stays the table's.
	const rates: ModelRates = {
		...base?.rates,
		provider: base?.rates.provider ?? provider,
		input,
		output,
	};
	if (override.cacheRead !== undefined) rates.cacheRead = override.cacheRead;
	if (override.cacheWrite !== undefined) {
		// The one cache-write rate the file can give applies to both kinds of write, so the
		// table's 1-hour rate, which would price some of them higher, no longer applies.
		rates.cacheWrite = override.cacheWrite;
		delete rates.cacheWrite1h;
	}
	delete rates.tiers;
	const tiers = tiersWithout(base?.rates.tiers, override);
	if (tiers.length > 0) rates.tiers = tiers;
	// The key is named only while a rate in effect still comes from that entry.
	const given: Partial<Record<TableRate, number>> = override;
	const fromTable =
		tiers.length > 0 ||
		TABLE_RATES.some(
			(field) => given[field] === undefined && rates[field] !== undefined,
		);
	return {
		ok: true,
		rates,
		tableKey: base && fromTable ? base.tableKey : null,
		fallback: false,
		overridden: true,
	};
}
