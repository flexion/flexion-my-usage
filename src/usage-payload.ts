// The data route's wire contract (myusage-4xu.118): what GET /api/usage.json returns and the
// frontend under src/web/ reads. Kept free of imports on purpose - src/web/ type-checks against
// this file under its own DOM-only tsconfig, so anything this file pulled in (node:* modules,
// the pricing pipeline) would drag Node's types into the browser build's program too. The one
// exception is a type from usage-version.ts, which is import-free itself.
// aggregate.ts re-exports the bucket types (DayBucket, ModelTotals, TokenMix) from here, so the
// aggregation code and the page share one definition instead of two that could drift.

import type { UsageVersion } from "./usage-version.js";

/** Where the server serves the payload and the page fetches it from. */
export const DATA_PATH = "/api/usage.json";

export interface ModelTotals {
	provider: string;
	model: string;
	notionalCost: number;
	tokens: number;
	/** Tokens billed at cost 0 because no published rate covered them. */
	unpricedTokens: number;
	/** Responses from this model on the day. */
	responses: number;
	/** True when a local price override priced some of these responses; absent otherwise. */
	overridden?: true;
	/**
	 * True when some of these responses were priced at the model maker's list price because the
	 * provider has no rule of its own (a gateway, a subscription plan); absent otherwise. A
	 * response priced by an override is `overridden`, never this.
	 */
	listPriced?: true;
}

/**
 * The five token buckets, disjoint per pricing.ts, summed over a stretch of responses. Their sum
 * is the stretch's `tokens`; the split is what the Daily Cost chart stacks in Tokens mode.
 */
export interface TokenBuckets {
	input: number;
	output: number;
	reasoning: number;
	cacheRead: number;
	cacheWrite: number;
}

/** One source's share of a day (myusage-gow.24): what the By source chart stacks. */
export interface SourceTotals {
	notionalCost: number;
	tokens: number;
	responses: number;
}

export interface DayBucket {
	/** Local calendar day, YYYY-MM-DD. */
	day: string;
	byModel: Record<string, ModelTotals>;
	/** The day's usage by source name, only the sources with a response that day (myusage-gow.24). */
	bySource: Record<string, SourceTotals>;
	notionalCost: number;
	tokens: number;
	responses: number;
	/** The day's `tokens`, split by bucket, across every model. */
	tokenBuckets: TokenBuckets;
}

/**
 * One day's tool counts (myusage-gow.46): the responses of that day from sources that record tool
 * calls, and those of them that called at least one. Both are zero on a quiet day. Over the
 * window they add up to TokenMix.toolReportingResponses and toolUsingResponses.
 */
export interface DayToolCounts {
	/** Local calendar day, YYYY-MM-DD: the same day as the DayBucket at the same place in `days`. */
	day: string;
	toolReportingResponses: number;
	toolUsingResponses: number;
}

/** What a model is priced at, in USD per million tokens (myusage-gow.51). */
export interface RatesPerMillion {
	input: number;
	output: number;
	/** Null when the price table's entry has no cache-read rate: responses that read the cache are unpriced. */
	cacheRead: number | null;
	/** Null when the entry has no cache-write rate: responses that wrote the cache are unpriced. */
	cacheWrite: number | null;
	/**
	 * Present only when the entry has a 1-hour cache-write rate (and no override of the cache-write
	 * rate replaced it): the rate of the part of the cache writes made to the 1-hour cache.
	 */
	cacheWrite1h?: number;
	/** Null when the entry has no reasoning rate of its own: reasoning is then billed as output. */
	reasoning: number | null;
	/**
	 * The long-context tiers (myusage-gow.71), smallest threshold first; present only when the entry
	 * has some. Each holds the rates in effect above its threshold, the base rate standing in for
	 * one the tier lacks.
	 */
	tiers?: TierRatesPerMillion[];
}

/**
 * What a response is priced at when its input, cache-read and cache-write tokens add up to more
 * than `threshold` tokens (myusage-gow.71): every one of its tokens, at these rates.
 */
export type TierRatesPerMillion = Omit<RatesPerMillion, "tiers"> & {
	threshold: number;
};

/**
 * The rates one model was priced with on the server's last look at the sources, and where they
 * came from (myusage-gow.51): what the model drawer's Rates block shows, so a person can check a
 * cost by hand. Every model with a response in the window has one, priced or not.
 */
export interface RateCard {
	provider: string;
	model: string;
	/** Null when no rate covers the model: its usage is unpriced. */
	rates: RatesPerMillion | null;
	/**
	 * The price-table key the rates were taken from (a bare model id, or a prefixed one such as
	 * gemini/... or bedrock_mantle/...); with an override, the key the rates the override leaves out
	 * came from. Null when no table entry supplied any rate in effect.
	 */
	tableKey: string | null;
	/** True when the rates are the model maker's list price, the provider having no rule of its own. */
	listPrice: boolean;
	/** True when the local price-overrides.json supplied some or all of the rates. */
	overridden: boolean;
}

/**
 * One model's five token buckets summed over its priced responses only (myusage-gow.52): a
 * response left unpriced because one of its buckets had no rate adds nothing to any of them. The
 * page multiplies them by the model's rates to say what its cost went on, and they then add up to
 * the model's notional cost.
 */
export interface PricedTokens extends PricedBuckets {
	provider: string;
	model: string;
	/**
	 * The buckets of the responses priced at a long-context tier, one entry per threshold that priced
	 * any (myusage-gow.71), smallest first. They are part of the buckets above, not on top of them:
	 * the rest were priced at the model's base rates. Absent when no response was priced at a tier.
	 */
	tiers?: TierTokens[];
}

/** Token buckets of priced responses. */
export interface PricedBuckets extends TokenBuckets {
	/**
	 * The part of `cacheWrite` made to the 1-hour cache, billed at the model's 1-hour rate when it
	 * has one. Present only when it is above zero.
	 */
	cacheWrite1h?: number;
}

/** The buckets of the responses priced at the tier with this threshold. */
export interface TierTokens extends PricedBuckets {
	threshold: number;
}

/** A model with usage no published rate covered, its unpriced tokens summed over the window. */
export interface UnpricedModel {
	provider: string;
	model: string;
	tokens: number;
}

/**
 * Every model with unpriced usage anywhere in `days`, tokens summed across days, largest first
 * (ties broken by model id, then provider). Moved here from aggregate.ts (myusage-gow.8) so the
 * page can list them: the figures are the same, only the file changed.
 */
export function unpricedModels(days: DayBucket[]): UnpricedModel[] {
	const totals = new Map<string, UnpricedModel>();
	for (const day of days) {
		for (const series of Object.values(day.byModel)) {
			if (series.unpricedTokens === 0) continue;
			const key = `${series.provider}\u0000${series.model}`;
			const existing = totals.get(key);
			if (existing) {
				existing.tokens += series.unpricedTokens;
			} else {
				totals.set(key, {
					provider: series.provider,
					model: series.model,
					tokens: series.unpricedTokens,
				});
			}
		}
	}
	return [...totals.values()].sort(
		(a, b) =>
			b.tokens - a.tokens ||
			a.model.localeCompare(b.model) ||
			a.provider.localeCompare(b.provider),
	);
}

/** A stretch of days' headline figures: what the KPI tiles show, summed over the days. */
export interface PeriodTotals {
	notionalCost: number;
	tokens: number;
	responses: number;
}

/** Each day's cost, tokens and responses summed over `days`. */
export function periodTotals(days: DayBucket[]): PeriodTotals {
	return days.reduce(
		(sum, day) => ({
			notionalCost: sum.notionalCost + day.notionalCost,
			tokens: sum.tokens + day.tokens,
			responses: sum.responses + day.responses,
		}),
		{ notionalCost: 0, tokens: 0, responses: 0 },
	);
}

/**
 * One model's cost, tokens and responses over the previous window (myusage-gow.40): what the By
 * Model table compares each row against. Only models with a response in that window are listed.
 */
export interface PreviousModelTotals extends PeriodTotals {
	provider: string;
	model: string;
}

/** How many times one tool was called in the window: its name, never anything sent to it. */
export interface ToolCount {
	tool: string;
	calls: number;
}

/** How many tools the Efficiency section lists. */
export const TOP_TOOLS = 5;

/**
 * What the window's responses were made of: the response count and each token bucket summed over
 * the window (myusage-gow.4). The raw sums, not rates, so the page derives its figures from one
 * source (see efficiencyOf) and an empty window reads as `responses: 0`.
 */
export interface TokenMix {
	responses: number;
	input: number;
	output: number;
	reasoning: number;
	/**
	 * The part of `output` that came from sources reporting reasoning separately. Output from a
	 * source that doesn't (Claude Code counts thinking inside output) is left out: its
	 * `reasoning` of 0 is "not split out", so counting its output would dilute the reasoning
	 * share toward a 0% nobody measured. See efficiencyOf.
	 */
	reasoningReportedOutput: number;
	/** How many of the window's responses came from a source reporting reasoning separately. */
	reasoningReportedResponses: number;
	cacheRead: number;
	cacheWrite: number;
	/** How many of the window's responses came from a source that records tool calls. */
	toolReportingResponses: number;
	/** Of those, the ones that called at least one tool. */
	toolUsingResponses: number;
	/** Every tool those responses called, most calls first, then by name (myusage-gow.19). */
	toolCalls: ToolCount[];
}

/** The Efficiency section's figures. A ratio is null when its denominator is zero. */
export interface Efficiency {
	/** Cache reads over all input-side tokens (fresh input, cache reads, cache writes). */
	cacheHitRate: number | null;
	/** Input-side tokens per response. */
	avgInputPerResponse: number;
	/** Output-side tokens (output plus reasoning) per response. */
	avgOutputPerResponse: number;
	/**
	 * Reasoning tokens over the output-side tokens of sources that report reasoning, so a mixed
	 * window is measured only where a split exists. Null when that basis is empty.
	 */
	reasoningShare: number | null;
	/**
	 * Whether any response in the window came from a source that reports reasoning separately,
	 * independent of its token totals: a reporting source whose responses carry no output yet has
	 * no share (null) but did report. False only when every source lacks the split, so the page
	 * says "not reported" instead of 0%.
	 */
	reasoningReported: boolean;
	/** True when some of the window's responses came from sources that don't report reasoning. */
	reasoningPartial: boolean;
	/**
	 * The share of the responses from sources that record tool calls that called a tool; null
	 * when no source in the window has its tool calls read (shown as "not read", never as 0%).
	 */
	toolUseRate: number | null;
	/** Whether any response in the window came from a source that records tool calls. */
	toolsReported: boolean;
	/** True when some of the window's responses came from sources that don't record tool calls. */
	toolsPartial: boolean;
	/** The most-called tools, at most TOP_TOOLS of them. */
	topTools: ToolCount[];
}

/** `part` over `whole`, or null when there is no whole to divide by. */
function ratio(part: number, whole: number): number | null {
	return whole > 0 ? part / whole : null;
}

/**
 * The window's efficiency figures, or null when it had no responses: with nothing to average
 * over, a figure of 0 would be a claim the data can't back, so the page shows an empty state.
 * Input-side and output-side follow pricing.ts's disjoint buckets: reasoning is billed beside
 * output, not inside it, so both are added to get what the model generated.
 */
export function efficiencyOf(mix: TokenMix): Efficiency | null {
	if (mix.responses === 0) return null;
	const inputSide = mix.input + mix.cacheRead + mix.cacheWrite;
	const outputSide = mix.output + mix.reasoning;
	const reasoningBasis = mix.reasoningReportedOutput + mix.reasoning;
	return {
		cacheHitRate: ratio(mix.cacheRead, inputSide),
		avgInputPerResponse: inputSide / mix.responses,
		avgOutputPerResponse: outputSide / mix.responses,
		reasoningShare: ratio(mix.reasoning, reasoningBasis),
		reasoningReported: mix.reasoningReportedResponses > 0,
		reasoningPartial: mix.reasoningReportedResponses < mix.responses,
		toolUseRate: ratio(mix.toolUsingResponses, mix.toolReportingResponses),
		toolsReported: mix.toolReportingResponses > 0,
		toolsPartial: mix.toolReportingResponses < mix.responses,
		topTools: mix.toolCalls.slice(0, TOP_TOOLS),
	};
}

/** One named skill's use in the window (myusage-gow.14). */
export interface SkillTotals {
	skill: string;
	/** How many times the skill was called. */
	invocations: number;
	/** Responses that ran inside it: those after a call, in the same turn. */
	responses: number;
	/** Notional cost of those responses. */
	notionalCost: number;
}

/** The Skills section's data for a window. */
export interface SkillsUsage {
	/**
	 * Responses in the window from sources that record skills: the denominator of coverage. Zero
	 * means no source in the window has skill data, which is not the same as no skill having run.
	 */
	reportingResponses: number;
	/** Largest notional cost first (see aggregateSkills). */
	bySkill: SkillTotals[];
}

/**
 * The share of the recording sources' responses that ran inside a skill, or null when no source
 * recorded skills (nothing to divide by).
 */
export function skillCoverage(skills: SkillsUsage): number | null {
	if (skills.reportingResponses === 0) return null;
	const inside = skills.bySkill.reduce((n, entry) => n + entry.responses, 0);
	return inside / skills.reportingResponses;
}

/**
 * How much of a source's window had a response time (myusage-gow.15): `timed` of its `responses`.
 * A source with `timed` of 0 does not report one, which is not the same as responding in no time.
 */
export interface LatencySource {
	source: string;
	/** Responses from the source in the window. */
	responses: number;
	/** Of those, the ones with a known duration. */
	timed: number;
}

/** One model's response times over the window, pooled across every source that reported them. */
export interface ModelLatency {
	provider: string;
	model: string;
	/** Responses with a known duration; the ones the percentiles are over. */
	responses: number;
	/** Milliseconds. */
	p50: number;
	p95: number;
	p99: number;
}

/** Response times over every timed response in the window, all models pooled (myusage-gow.48). */
export interface OverallLatency {
	/** Responses with a known duration; the ones the percentiles are over. */
	responses: number;
	/** Milliseconds. */
	p50: number;
	p95: number;
	p99: number;
}

/**
 * The upper edges, in milliseconds, of the response time buckets (the hosted dashboard's): under
 * 2 s, 2 to 5 s, 5 to 10 s, 10 to 20 s, 20 to 40 s and 40 to 80 s, then 80 s and over. Defined here
 * so the server that counts and the page that labels share it.
 */
export const LATENCY_BUCKET_BOUNDS_MS = [
	2_000, 5_000, 10_000, 20_000, 40_000, 80_000,
];

/** The bucket a response of `ms` milliseconds falls in: an edge belongs to the higher bucket. */
export function latencyBucketIndex(ms: number): number {
	let index = 0;
	while (
		index < LATENCY_BUCKET_BOUNDS_MS.length &&
		ms >= (LATENCY_BUCKET_BOUNDS_MS[index] as number)
	) {
		index++;
	}
	return index;
}

/**
 * How a timed response used the prompt cache (myusage-gow.50), by its own cache tokens: `none`
 * read none and wrote none; otherwise by the share of its cache tokens that were writes, a `hit`
 * under 10%, a `miss` over 80% and anything else `mixed`.
 */
export type CacheBehavior = "none" | "hit" | "mixed" | "miss";

/** The four behaviours in the order the Response latency table lists them. */
export const CACHE_BEHAVIORS: readonly CacheBehavior[] = [
	"none",
	"hit",
	"mixed",
	"miss",
];

/** The behaviour of a response that read `cacheRead` and wrote `cacheWrite` cache tokens. */
export function cacheBehavior(
	cacheRead: number,
	cacheWrite: number,
): CacheBehavior {
	const total = cacheRead + cacheWrite;
	if (total === 0) return "none";
	const written = cacheWrite / total;
	if (written < 0.1) return "hit";
	return written > 0.8 ? "miss" : "mixed";
}

/** The timed responses of one cache behaviour: how many, and their response times in ms. */
export interface CacheLatency {
	behavior: CacheBehavior;
	/** Timed responses of this behaviour; 0 when there are none, and then so are the percentiles. */
	responses: number;
	/** Milliseconds. */
	p50: number;
	p95: number;
	p99: number;
}

/** The Response latency section's data for a window. */
export interface LatencyUsage {
	/** Every source with a response in the window, by name. */
	sources: LatencySource[];
	/** Models with at least one timed response, the most timed responses first. */
	byModel: ModelLatency[];
	/** Over every timed response in the window; null when none has a recorded time. */
	overall: OverallLatency | null;
	/**
	 * How many timed responses fall in each of the seven buckets of LATENCY_BUCKET_BOUNDS_MS, all
	 * models and sources together, shortest first (myusage-gow.49). Always seven; a response with
	 * no recorded time is in none.
	 */
	buckets: number[];
	/**
	 * The timed responses by cache behaviour, all models and sources together (myusage-gow.50).
	 * Always four, in CACHE_BEHAVIORS order; a behaviour with no timed response has 0 responses.
	 */
	byCacheBehavior: CacheLatency[];
}

/** The project a response with no known folder is filed under. */
export const UNKNOWN_PROJECT = "unknown";

/** One project's use in the window (myusage-gow.17): the folder, as the source recorded it. */
export interface ProjectTotals {
	/** The folder's full path, or UNKNOWN_PROJECT. */
	project: string;
	responses: number;
	tokens: number;
	notionalCost: number;
}

/** How many sessions the Sessions section lists: the window's costliest. */
export const TOP_SESSIONS = 10;

/**
 * One session's use in the window (myusage-gow.22): the responses it made inside the window,
 * never its messages. A session is one source's session id.
 */
export interface SessionTotals {
	sessionId: string;
	source: string;
	/** The folder of its earliest response that has one, or UNKNOWN_PROJECT. */
	project: string;
	/** When its earliest response in the window completed, as an ISO 8601 timestamp. */
	start: string;
	/** When its latest response in the window completed, as an ISO 8601 timestamp. */
	end: string;
	responses: number;
	tokens: number;
	notionalCost: number;
	/** Each model it used, with that model's share of the figures above; costliest first. */
	models: ModelTotals[];
}

/**
 * One day's usage of one model from one source (myusage-gow.18): a row of the CSV export. The
 * five token buckets are kept apart (they are disjoint, see pricing.ts); `notionalCost` is the
 * priced sum, 0 for tokens no published rate covered, and `unpricedTokens` says how many of the
 * line's tokens those were (a response flagged unpriced adds all its tokens).
 */
export interface UsageRow {
	/** Local calendar day, YYYY-MM-DD. */
	day: string;
	source: string;
	provider: string;
	model: string;
	responses: number;
	input: number;
	output: number;
	cacheRead: number;
	cacheWrite: number;
	reasoning: number;
	notionalCost: number;
	/** How many of the line's tokens (all five buckets) had no rate, so its cost leaves them out. */
	unpricedTokens: number;
}

/**
 * How many of the discovered databases failed to read, and how many were discovered in total
 * (myusage-4xu.98). A per-database read failure is non-fatal - the run continues on what's left,
 * with a warning on stderr - so the page names the count itself; otherwise a browser showing a
 * subset of the user's data reads as the whole picture. `skipped === total` never reaches the
 * page: that all-failed case is runCli's own EXIT_FAILURE branch, which returns before serving.
 */
export interface SkippedDatabases {
	skipped: number;
	total: number;
}

export interface UsagePayload {
	/** One bucket per day in the window, oldest first, zero-filled (see aggregateDaily). */
	days: DayBucket[];
	/** The day's tool counts, one per day of `days` and in its order, for the Efficiency chart. */
	toolDays: DayToolCounts[];
	/**
	 * The totals of the window of the same length just before this one (myusage-gow.3): what the
	 * KPI tiles' change badges compare against. Totals only: the Daily Cost chart also draws its
	 * per-day average (the total over the window's day count) as a dashed reference line.
	 */
	previous: PeriodTotals;
	/**
	 * The same previous window's figures per model (myusage-gow.40), from the same pass: the By
	 * Model table's change column. Their cost, tokens and responses add up to `previous`.
	 */
	previousByModel: PreviousModelTotals[];
	/**
	 * The rate card of every model with a response in the window and of no other (myusage-gow.51),
	 * as the server priced them on its last look: the model drawer's Rates block.
	 */
	rates: RateCard[];
	/**
	 * Each model's tokens over its priced responses, one per model with a response in the window
	 * (myusage-gow.52); the page looks one up by the model's key. The By Model table's cost bars and
	 * the model drawer's 'Where the cost goes' list multiply them by the rate cards' rates.
	 */
	pricedTokens: PricedTokens[];
	/** The window's token mix, for the Efficiency section (myusage-gow.4). */
	efficiency: TokenMix;
	/** Which named skills ran in the window and what they cost (myusage-gow.14). */
	skills: SkillsUsage;
	/** How long responses took, per model, for the Response latency section (myusage-gow.15). */
	latency: LatencyUsage;
	/** Where the window's usage came from, largest notional cost first (myusage-gow.17). */
	projects: ProjectTotals[];
	/** The window's costliest sessions, at most TOP_SESSIONS, costliest first (myusage-gow.22). */
	sessions: SessionTotals[];
	/**
	 * How many sessions had a response in the window, for the chosen source: the whole the ten
	 * listed above were cut from, so the Sessions note can say so (myusage-gow.78).
	 */
	sessionCount: number;
	/**
	 * The window's usage per day, source, provider and model, oldest day first, for the CSV export
	 * (myusage-gow.18). Quiet days have no row, unlike `days`.
	 */
	breakdown: UsageRow[];
	/**
	 * Every source with usage anywhere in what was scanned, in the page's order (see
	 * usage-source.ts), whichever one this payload is filtered to (myusage-gow.24): the page's source
	 * picker offers these, and a window with none of a source still lists it.
	 */
	sources: string[];
	/**
	 * What the person's subscriptions cost per month in dollars (`--plan`, myusage-gow.23), or
	 * null when none was given: the page then shows no Plan Value tile.
	 */
	planMonthlyPrice: number | null;
	skipped: SkippedDatabases;
	/**
	 * How far back each source's usage reaches (myusage-gow.72): the local day (YYYY-MM-DD) its
	 * oldest session file was last modified (Claude Code, Codex), or for opencode, whose history is
	 * one database, the day of its earliest response. A source with no file is absent. A file's age
	 * is not the age of what it holds (a transcript last written on the 14th can hold a response
	 * from September), but it is what a cleanup of old files goes by, so earlier days can be
	 * missing from the source's usage. Whichever window or source this payload is for, it is the
	 * same: the page compares it with the window's first day (see usage-coverage.ts).
	 */
	oldestDays: Record<string, string>;
	/**
	 * The IANA name of the time zone of the my-usage process (myusage-gow.92), e.g. "Europe/Berlin":
	 * the zone the days above are counted in. The page draws times in the browser's zone, so when the
	 * two are at different offsets (a page reached through a forwarded port from another zone, a run
	 * with TZ set) a line under the title says which zone the days follow. Null when Node cannot
	 * name the zone (a TZ it applies but cannot name, such as JST-9 or an unknown Foo/Bar) or names it with something Intl rejects; the page then
	 * says nothing. A server older than this field leaves it out, which the page treats the same.
	 */
	timeZone: string | null;
	/**
	 * The reading (the version route's answer: newest response time per source, and the skipped and
	 * total database counts) of the look this payload was built from (myusage-gow.63). The page
	 * keeps it as its baseline, so a later check that reads differently refetches, and usage that
	 * lands after the look cannot be missed, because both come from one snapshot. The page then
	 * needs no version request before it shows its first answer.
	 */
	reading: UsageVersion;
}

/** The data route's response body. */
export function usagePayloadJson(payload: UsagePayload): string {
	return JSON.stringify(payload);
}
