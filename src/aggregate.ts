import { percentile } from "./percentile.js";
import { cacheWrite1hOf, type PricedRow } from "./pricing.js";
import {
	CACHE_BEHAVIORS,
	cacheBehavior,
	type DayBucket,
	type DayToolCounts,
	LATENCY_BUCKET_BOUNDS_MS,
	type LatencySource,
	type LatencyUsage,
	latencyBucketIndex,
	type ModelLatency,
	type ModelTotals,
	type OverallLatency,
	type PeriodTotals,
	type PreviousModelTotals,
	type PricedBuckets,
	type PricedTokens,
	type ProjectTotals,
	type RateCard,
	type SessionTotals,
	type SkillsUsage,
	type SkillTotals,
	type SourceTotals,
	TOP_SESSIONS,
	type TokenMix,
	type ToolCount,
	UNKNOWN_PROJECT,
	type UsagePayload,
	type UsageRow,
} from "./usage-payload.js";

// The bucket shapes live in usage-payload.ts, the data route's wire contract, so the page and
// this aggregation share one definition. Re-exported so existing importers keep one entry point.
export type {
	DayBucket,
	ModelTotals,
	SourceTotals,
	TokenBuckets,
	TokenMix,
} from "./usage-payload.js";

/**
 * All five token buckets, disjoint per pricing.ts, summed into one response total.
 *
 * Trusts every bucket is already finite and non-negative (see `NormalizedUsageRow.tokens` in
 * sources/types.ts) and does no validation or clamping of its own. That trust holds today only
 * because opencode.ts's `bucket()` is the sole adapter's clamp; a second `UsageSource` that
 * skips the same clamp would have its NaN/negative values summed here without complaint.
 */
function tokenTotal(tokens: PricedRow["tokens"]): number {
	return (
		tokens.input +
		tokens.output +
		tokens.reasoning +
		tokens.cacheRead +
		tokens.cacheWrite
	);
}

/**
 * The local calendar day a timestamp falls on, as a day-count from the epoch. Built from local
 * Y/M/D read through `Date.UTC`, so comparing two of these is calendar-day arithmetic: never off
 * by an hour across a daylight-saving change, unlike diffing raw epoch milliseconds.
 */
function dayNumber(date: Date): number {
	return Math.floor(
		Date.UTC(date.getFullYear(), date.getMonth(), date.getDate()) / 86_400_000,
	);
}

/** The YYYY-MM-DD label for a day-count produced by `dayNumber`. */
function dayLabel(day: number): string {
	const asUtc = new Date(day * 86_400_000);
	const pad = (n: number) => String(n).padStart(2, "0");
	return `${asUtc.getUTCFullYear()}-${pad(asUtc.getUTCMonth() + 1)}-${pad(asUtc.getUTCDate())}`;
}

/** Group key for a (provider, model) pair; a gateway's model id may itself contain a slash. */
function seriesKey(provider: string, model: string): string {
	return `${provider}\u0000${model}`;
}

// How the figures are computed (myusage-gow.29). A year of heavy usage is 730,000 rows, and every
// section reads every row, so the cost is in how often and how expensively the rows are read:
// - `tabulate` reads each row ONCE, when the rows are loaded, into columns: typed arrays of the
//   numbers each section sums, small integers naming each row's source, model, session and
//   project, and a few flag bits. Rows are objects of many shapes (a field present on one source's
//   rows is missing on another's), and reading fields from them is slow; a column read is not.
// - `sweep` then makes ONE pass over the columns per request and hands each row in the window to
//   every section's collector, instead of one pass per section.
// `aggregateWindow` runs all the collectors together, which is what the data route does; each
// `aggregateX` below runs one on its own, over the same code, so a section is computed the same
// way whichever entry point asked.

const UNPRICED = 1;
const OVERRIDDEN = 2;
const REASONING_UNREPORTED = 4;
const TOOLS_REPORTED = 8;
/** Called at least one tool (only a row that reports tools can). */
const CALLED_TOOLS = 16;
const SKILLS_REPORTED = 32;
/** Named a skill it ran inside, or invoked one (only a row that reports skills can). */
const HAS_SKILL_DATA = 64;
/** Has a response time. */
const TIMED = 128;
/** Names the folder it was made in. */
const HAS_PROJECT = 256;
/** Priced at the model maker's list price, the row's provider having no rule of its own. */
const LIST_PRICED = 512;

/** A (provider, model) pair seen in the rows: its group key and where it is in `RowTable.series`. */
interface SeriesInfo {
	provider: string;
	model: string;
	key: string;
	/** The rate card its rows share (the first row's: pricing gives every row of a model the same). */
	rateCard: RateCard;
}

/**
 * Priced rows as columns, built once by `tabulate`. Index `i` is the same row in every column;
 * ids (`source`, `series`, `session`, `project`) index the lists beside them. `rows` is kept for
 * the few fields that are lists of names (tools, skills), read only for the rows that have them.
 */
export interface RowTable {
	rows: readonly PricedRow[];
	length: number;
	/** `dayNumber` of the row's local calendar day; NaN for a timestamp that is not a time. */
	day: Float64Array;
	/** Milliseconds since the epoch. */
	madeAt: Float64Array;
	source: Int32Array;
	series: Int32Array;
	session: Int32Array;
	/** Which project the row is filed under, UNKNOWN_PROJECT for one with no folder. */
	project: Int32Array;
	/** The five token buckets summed, as `tokenTotal` sums them. */
	tokens: Float64Array;
	input: Float64Array;
	output: Float64Array;
	reasoning: Float64Array;
	cacheRead: Float64Array;
	cacheWrite: Float64Array;
	/** The part of `cacheWrite` made to the 1-hour cache. */
	cacheWrite1h: Float64Array;
	/** The long-context threshold the row was priced at, 0 for a row priced at the base rates. */
	longContext: Float64Array;
	notionalCost: Float64Array;
	durationMs: Float64Array;
	flags: Uint16Array;
	/** Where the row's tool calls start in `toolRefs`, and how many it made. */
	toolStart: Int32Array;
	toolCount: Int32Array;
	/** Every row's tool calls end to end, each an index into `toolNames`. */
	toolRefs: number[];
	toolNames: string[];
	sourceNames: string[];
	seriesInfo: SeriesInfo[];
	/** Each session's id and its source, by session id. */
	sessions: { sessionId: string; source: number }[];
	projectNames: string[];
}

/** Reads every row once into columns. See the note above. */
export function tabulate(rows: readonly PricedRow[]): RowTable {
	const n = rows.length;
	const table: RowTable = {
		rows,
		length: n,
		day: new Float64Array(n),
		madeAt: new Float64Array(n),
		source: new Int32Array(n),
		series: new Int32Array(n),
		session: new Int32Array(n),
		project: new Int32Array(n),
		tokens: new Float64Array(n),
		input: new Float64Array(n),
		output: new Float64Array(n),
		reasoning: new Float64Array(n),
		cacheRead: new Float64Array(n),
		cacheWrite: new Float64Array(n),
		cacheWrite1h: new Float64Array(n),
		longContext: new Float64Array(n),
		notionalCost: new Float64Array(n),
		durationMs: new Float64Array(n),
		flags: new Uint16Array(n),
		toolStart: new Int32Array(n),
		toolCount: new Int32Array(n),
		toolRefs: [],
		toolNames: [],
		sourceNames: [],
		seriesInfo: [],
		sessions: [],
		projectNames: [],
	};
	const sourceIds = new Map<string, number>();
	const seriesIds = new Map<string, Map<string, number>>();
	// Per source, its sessions by the source's own id for them: two sources may reuse one.
	const sessionIds: Map<string, number>[] = [];
	// A row with no folder is filed under UNKNOWN_PROJECT, which is project 0 so a session that
	// never saw a folder is already filed there.
	const toolIds = new Map<string, number>();
	const projectIds = new Map<string, number>([[UNKNOWN_PROJECT, 0]]);
	table.projectNames.push(UNKNOWN_PROJECT);
	for (let i = 0; i < n; i++) {
		const row = rows[i] as PricedRow;
		let source = sourceIds.get(row.source);
		if (source === undefined) {
			source = table.sourceNames.length;
			table.sourceNames.push(row.source);
			sourceIds.set(row.source, source);
			sessionIds.push(new Map());
		}
		let models = seriesIds.get(row.provider);
		if (models === undefined) {
			models = new Map();
			seriesIds.set(row.provider, models);
		}
		let series = models.get(row.model);
		if (series === undefined) {
			series = table.seriesInfo.length;
			table.seriesInfo.push({
				provider: row.provider,
				model: row.model,
				key: seriesKey(row.provider, row.model),
				rateCard: row.rateCard,
			});
			models.set(row.model, series);
		}
		const ofSource = sessionIds[source] as Map<string, number>;
		let session = ofSource.get(row.sessionId);
		if (session === undefined) {
			session = table.sessions.length;
			table.sessions.push({ sessionId: row.sessionId, source });
			ofSource.set(row.sessionId, session);
		}
		const projectName = row.project ?? UNKNOWN_PROJECT;
		let project = projectIds.get(projectName);
		if (project === undefined) {
			project = table.projectNames.length;
			table.projectNames.push(projectName);
			projectIds.set(projectName, project);
		}
		table.day[i] = dayNumber(row.timestamp);
		table.madeAt[i] = row.timestamp.getTime();
		table.source[i] = source;
		table.series[i] = series;
		table.session[i] = session;
		table.project[i] = project;
		table.tokens[i] = tokenTotal(row.tokens);
		table.input[i] = row.tokens.input;
		table.output[i] = row.tokens.output;
		table.reasoning[i] = row.tokens.reasoning;
		table.cacheRead[i] = row.tokens.cacheRead;
		table.cacheWrite[i] = row.tokens.cacheWrite;
		table.cacheWrite1h[i] = cacheWrite1hOf(row.tokens);
		table.longContext[i] = row.longContextThreshold ?? 0;
		table.notionalCost[i] = row.notionalCost;
		table.durationMs[i] = row.durationMs ?? 0;
		let flags = 0;
		if (row.unpriced) flags |= UNPRICED;
		if (row.overridden) flags |= OVERRIDDEN;
		if (row.priceLabel !== undefined) flags |= LIST_PRICED;
		if (row.reasoningUnreported) flags |= REASONING_UNREPORTED;
		if (row.toolsReported) {
			flags |= TOOLS_REPORTED;
			const called = row.toolCalls ?? [];
			if (called.length > 0) {
				flags |= CALLED_TOOLS;
				table.toolStart[i] = table.toolRefs.length;
				table.toolCount[i] = called.length;
				for (const tool of called) {
					let id = toolIds.get(tool);
					if (id === undefined) {
						id = table.toolNames.length;
						table.toolNames.push(tool);
						toolIds.set(tool, id);
					}
					table.toolRefs.push(id);
				}
			}
		}
		if (row.skillsReported) {
			flags |= SKILLS_REPORTED;
			if (row.skill !== undefined || (row.skillInvocations ?? []).length > 0)
				flags |= HAS_SKILL_DATA;
		}
		if (row.durationMs !== undefined) flags |= TIMED;
		if (row.project !== undefined) flags |= HAS_PROJECT;
		table.flags[i] = flags;
	}
	return table;
}

/** `rows` as a table: a table already made is used as it is. */
function tableOf(rows: readonly PricedRow[] | RowTable): RowTable {
	return Array.isArray(rows) ? tabulate(rows) : (rows as RowTable);
}

/** The window's days: how many, and the day number of the first. */
interface Span {
	dayCount: number;
	firstDay: number;
}

function spanOf(dayCount: number, now: Date): Span {
	return { dayCount, firstDay: dayNumber(now) - (dayCount - 1) };
}

/** One section's accumulation: fed every row in the window, then asked for its answer. */
interface Collector<T> {
	/** Row `i`, whose day is `index` days after the window's first. */
	add(i: number, index: number): void;
	finish(): T;
}

/**
 * One pass over the table: each row inside the window goes to every collector. A row in the
 * window just before it (the same number of days, ending the day before it starts) goes to
 * `earlier`, if there is one, with its day counted from that window's first. Any other row is
 * passed over, and so is one from a source other than `source` (a source id, or -1 for all).
 */
function sweep(
	table: RowTable,
	span: Span,
	source: number,
	collectors: readonly Pick<Collector<unknown>, "add">[],
	earlier?: (i: number, index: number) => void,
): void {
	const { dayCount, firstDay } = span;
	const { day, length } = table;
	const sourceOf = table.source;
	for (let i = 0; i < length; i++) {
		if (source >= 0 && sourceOf[i] !== source) continue;
		const index = (day[i] as number) - firstDay;
		if (index >= 0 && index < dayCount) {
			for (let c = 0; c < collectors.length; c++) {
				(collectors[c] as Pick<Collector<unknown>, "add">).add(i, index);
			}
		} else if (earlier !== undefined && index < 0 && index >= -dayCount) {
			earlier(i, dayCount + index);
		}
	}
}

/** One collector run alone over `rows`. */
function collectOne<T>(
	rows: readonly PricedRow[] | RowTable,
	span: Span,
	collector: (table: RowTable, span: Span, source: number) => Collector<T>,
): T {
	const table = tableOf(rows);
	const collected = collector(table, span, -1);
	sweep(table, span, -1, [collected]);
	return collected.finish();
}

function dailyCollector(
	t: RowTable,
	{ dayCount, firstDay }: Span,
): Collector<DayBucket[]> {
	const seriesCount = t.seriesInfo.length;
	const sourceCount = t.sourceNames.length;
	const zeros = () => new Float64Array(dayCount);
	const responses = new Float64Array(dayCount);
	const tokens = zeros();
	const cost = zeros();
	const buckets = {
		input: zeros(),
		output: zeros(),
		reasoning: zeros(),
		cacheRead: zeros(),
		cacheWrite: zeros(),
	};
	// Each day's figures per model and per source, by `day * count + id`, and which were seen on
	// each day in the order they first were (the order the day's record lists them in).
	const modelResponses = new Float64Array(dayCount * seriesCount);
	const modelCost = new Float64Array(dayCount * seriesCount);
	const modelTokens = new Float64Array(dayCount * seriesCount);
	const modelUnpriced = new Float64Array(dayCount * seriesCount);
	const modelOverridden = new Uint8Array(dayCount * seriesCount);
	const modelListPriced = new Uint8Array(dayCount * seriesCount);
	const modelsSeen: number[][] = Array.from({ length: dayCount }, () => []);
	const sourceResponses = new Float64Array(dayCount * sourceCount);
	const sourceCost = new Float64Array(dayCount * sourceCount);
	const sourceTokens = new Float64Array(dayCount * sourceCount);
	const sourcesSeen: number[][] = Array.from({ length: dayCount }, () => []);
	return {
		add(i, index) {
			const total = t.tokens[i] as number;
			const price = t.notionalCost[i] as number;
			responses[index] = (responses[index] as number) + 1;
			tokens[index] = (tokens[index] as number) + total;
			cost[index] = (cost[index] as number) + price;
			buckets.input[index] =
				(buckets.input[index] as number) + (t.input[i] as number);
			buckets.output[index] =
				(buckets.output[index] as number) + (t.output[i] as number);
			buckets.reasoning[index] =
				(buckets.reasoning[index] as number) + (t.reasoning[i] as number);
			buckets.cacheRead[index] =
				(buckets.cacheRead[index] as number) + (t.cacheRead[i] as number);
			buckets.cacheWrite[index] =
				(buckets.cacheWrite[index] as number) + (t.cacheWrite[i] as number);

			const source = index * sourceCount + (t.source[i] as number);
			if (sourceResponses[source] === 0) {
				(sourcesSeen[index] as number[]).push(t.source[i] as number);
			}
			sourceResponses[source] = (sourceResponses[source] as number) + 1;
			sourceCost[source] = (sourceCost[source] as number) + price;
			sourceTokens[source] = (sourceTokens[source] as number) + total;

			const model = index * seriesCount + (t.series[i] as number);
			if (modelResponses[model] === 0) {
				(modelsSeen[index] as number[]).push(t.series[i] as number);
			}
			modelResponses[model] = (modelResponses[model] as number) + 1;
			modelCost[model] = (modelCost[model] as number) + price;
			modelTokens[model] = (modelTokens[model] as number) + total;
			const flags = t.flags[i] as number;
			if (flags & UNPRICED) {
				modelUnpriced[model] = (modelUnpriced[model] as number) + total;
			}
			if (flags & OVERRIDDEN) modelOverridden[model] = 1;
			if (flags & LIST_PRICED) modelListPriced[model] = 1;
		},
		finish() {
			const days: DayBucket[] = [];
			for (let index = 0; index < dayCount; index++) {
				const byModel: Record<string, ModelTotals> = {};
				for (const id of modelsSeen[index] as number[]) {
					const { provider, model, key } = t.seriesInfo[id] as SeriesInfo;
					const cell = index * seriesCount + id;
					const totals: ModelTotals = {
						provider,
						model,
						notionalCost: modelCost[cell] as number,
						tokens: modelTokens[cell] as number,
						unpricedTokens: modelUnpriced[cell] as number,
						responses: modelResponses[cell] as number,
					};
					if (modelOverridden[cell]) totals.overridden = true;
					if (modelListPriced[cell]) totals.listPriced = true;
					byModel[key] = totals;
				}
				// No prototype, so any name is safe as a key: "__proto__" or "constructor" is just a key here.
				const bySource: Record<string, SourceTotals> = Object.create(null);
				for (const id of sourcesSeen[index] as number[]) {
					const cell = index * sourceCount + id;
					bySource[t.sourceNames[id] as string] = {
						notionalCost: sourceCost[cell] as number,
						tokens: sourceTokens[cell] as number,
						responses: sourceResponses[cell] as number,
					};
				}
				days.push({
					day: dayLabel(firstDay + index),
					byModel,
					bySource,
					notionalCost: cost[index] as number,
					tokens: tokens[index] as number,
					responses: responses[index] as number,
					tokenBuckets: {
						input: buckets.input[index] as number,
						output: buckets.output[index] as number,
						reasoning: buckets.reasoning[index] as number,
						cacheRead: buckets.cacheRead[index] as number,
						cacheWrite: buckets.cacheWrite[index] as number,
					},
				});
			}
			return days;
		},
	};
}

/**
 * The totals of the window just before the one being aggregated, summed the way `periodTotals`
 * sums daily buckets (each day's figures first, then the days oldest first) so the answer is the
 * same figure, not merely a close one; and each model's own totals over it (myusage-gow.40), from
 * the same rows, listed in the order the models first appeared.
 */
function previousCollector(t: RowTable, dayCount: number, stop?: Date) {
	// A response made after the stop (a millisecond count) is left out; with no stop, none is.
	const stopAt = stop === undefined ? Number.POSITIVE_INFINITY : stop.getTime();
	const cost = new Float64Array(dayCount);
	const tokens = new Float64Array(dayCount);
	const responses = new Float64Array(dayCount);
	const seriesCount = t.seriesInfo.length;
	const modelCost = new Float64Array(seriesCount);
	const modelTokens = new Float64Array(seriesCount);
	const modelResponses = new Float64Array(seriesCount);
	return {
		add(i: number, index: number): void {
			if ((t.madeAt[i] as number) > stopAt) return;
			cost[index] = (cost[index] as number) + (t.notionalCost[i] as number);
			tokens[index] = (tokens[index] as number) + (t.tokens[i] as number);
			responses[index] = (responses[index] as number) + 1;
			const series = t.series[i] as number;
			modelCost[series] =
				(modelCost[series] as number) + (t.notionalCost[i] as number);
			modelTokens[series] =
				(modelTokens[series] as number) + (t.tokens[i] as number);
			modelResponses[series] = (modelResponses[series] as number) + 1;
		},
		finish(): { total: PeriodTotals; byModel: PreviousModelTotals[] } {
			const total: PeriodTotals = { notionalCost: 0, tokens: 0, responses: 0 };
			for (let index = 0; index < dayCount; index++) {
				total.notionalCost += cost[index] as number;
				total.tokens += tokens[index] as number;
				total.responses += responses[index] as number;
			}
			const byModel: PreviousModelTotals[] = [];
			t.seriesInfo.forEach(({ provider, model }, id) => {
				if ((modelResponses[id] as number) === 0) return;
				byModel.push({
					provider,
					model,
					notionalCost: modelCost[id] as number,
					tokens: modelTokens[id] as number,
					responses: modelResponses[id] as number,
				});
			});
			return { total, byModel };
		},
	};
}

// Where each figure of the token mix sits in the collector's running sums. Plain numbers in a
// typed array, not fields of an object: a field holding a number is a box the engine allocates
// again at every `+=`, and this adds to each of them for every row.
const MIX_RESPONSES = 0;
const MIX_INPUT = 1;
const MIX_OUTPUT = 2;
const MIX_REASONING = 3;
const MIX_REASONING_REPORTED_OUTPUT = 4;
const MIX_REASONING_REPORTED_RESPONSES = 5;
const MIX_CACHE_READ = 6;
const MIX_CACHE_WRITE = 7;
const MIX_TOOL_REPORTING = 8;
const MIX_TOOL_USING = 9;
const MIX_FIGURES = 10;

/** Each day's tool counts: the responses of sources that record tool calls, and those that called one. */
function toolDaysCollector(
	t: RowTable,
	{ dayCount, firstDay }: Span,
): Collector<DayToolCounts[]> {
	const reporting = new Float64Array(dayCount);
	const using = new Float64Array(dayCount);
	return {
		add(i, index) {
			const flags = t.flags[i] as number;
			if (!(flags & TOOLS_REPORTED)) return;
			reporting[index] = (reporting[index] as number) + 1;
			if (flags & CALLED_TOOLS) using[index] = (using[index] as number) + 1;
		},
		finish() {
			return Array.from({ length: dayCount }, (_, index) => ({
				day: dayLabel(firstDay + index),
				toolReportingResponses: reporting[index] as number,
				toolUsingResponses: using[index] as number,
			}));
		},
	};
}

function tokenMixCollector(t: RowTable): Collector<TokenMix> {
	const sums = new Float64Array(MIX_FIGURES);
	const calls = new Float64Array(t.toolNames.length);
	return {
		add(i) {
			const flags = t.flags[i] as number;
			sums[MIX_RESPONSES] = (sums[MIX_RESPONSES] as number) + 1;
			sums[MIX_INPUT] = (sums[MIX_INPUT] as number) + (t.input[i] as number);
			sums[MIX_OUTPUT] = (sums[MIX_OUTPUT] as number) + (t.output[i] as number);
			sums[MIX_REASONING] =
				(sums[MIX_REASONING] as number) + (t.reasoning[i] as number);
			if (!(flags & REASONING_UNREPORTED)) {
				sums[MIX_REASONING_REPORTED_RESPONSES] =
					(sums[MIX_REASONING_REPORTED_RESPONSES] as number) + 1;
				sums[MIX_REASONING_REPORTED_OUTPUT] =
					(sums[MIX_REASONING_REPORTED_OUTPUT] as number) +
					(t.output[i] as number);
			}
			sums[MIX_CACHE_READ] =
				(sums[MIX_CACHE_READ] as number) + (t.cacheRead[i] as number);
			sums[MIX_CACHE_WRITE] =
				(sums[MIX_CACHE_WRITE] as number) + (t.cacheWrite[i] as number);
			if (!(flags & TOOLS_REPORTED)) return;
			sums[MIX_TOOL_REPORTING] = (sums[MIX_TOOL_REPORTING] as number) + 1;
			if (!(flags & CALLED_TOOLS)) return;
			sums[MIX_TOOL_USING] = (sums[MIX_TOOL_USING] as number) + 1;
			const first = t.toolStart[i] as number;
			const end = first + (t.toolCount[i] as number);
			for (let at = first; at < end; at++) {
				const tool = t.toolRefs[at] as number;
				calls[tool] = (calls[tool] as number) + 1;
			}
		},
		finish() {
			const toolCalls: ToolCount[] = [];
			t.toolNames.forEach((tool, id) => {
				if ((calls[id] as number) > 0) {
					toolCalls.push({ tool, calls: calls[id] as number });
				}
			});
			toolCalls.sort(
				(a, b) => b.calls - a.calls || a.tool.localeCompare(b.tool),
			);
			return {
				responses: sums[MIX_RESPONSES] as number,
				input: sums[MIX_INPUT] as number,
				output: sums[MIX_OUTPUT] as number,
				reasoning: sums[MIX_REASONING] as number,
				reasoningReportedOutput: sums[MIX_REASONING_REPORTED_OUTPUT] as number,
				reasoningReportedResponses: sums[
					MIX_REASONING_REPORTED_RESPONSES
				] as number,
				cacheRead: sums[MIX_CACHE_READ] as number,
				cacheWrite: sums[MIX_CACHE_WRITE] as number,
				toolReportingResponses: sums[MIX_TOOL_REPORTING] as number,
				toolUsingResponses: sums[MIX_TOOL_USING] as number,
				toolCalls,
			};
		},
	};
}

function skillsCollector(t: RowTable): Collector<SkillsUsage> {
	const bySkill = new Map<string, SkillTotals>();
	const entry = (skill: string): SkillTotals => {
		let totals = bySkill.get(skill);
		if (!totals) {
			totals = { skill, invocations: 0, responses: 0, notionalCost: 0 };
			bySkill.set(skill, totals);
		}
		return totals;
	};
	let reportingResponses = 0;
	return {
		add(i) {
			const flags = t.flags[i] as number;
			if (!(flags & SKILLS_REPORTED)) return;
			reportingResponses += 1;
			if (!(flags & HAS_SKILL_DATA)) return;
			const row = t.rows[i] as PricedRow;
			for (const skill of row.skillInvocations ?? [])
				entry(skill).invocations += 1;
			if (row.skill !== undefined) {
				const totals = entry(row.skill);
				totals.responses += 1;
				totals.notionalCost += t.notionalCost[i] as number;
			}
		},
		finish: () => ({
			reportingResponses,
			bySkill: [...bySkill.values()].sort(
				(a, b) =>
					b.notionalCost - a.notionalCost ||
					b.invocations - a.invocations ||
					a.skill.localeCompare(b.skill),
			),
		}),
	};
}

/** Two ascending lists as one ascending list, in one pass. */
function mergeTwo(a: Float64Array, b: Float64Array): Float64Array {
	const out = new Float64Array(a.length + b.length);
	let i = 0;
	let j = 0;
	let k = 0;
	while (i < a.length && j < b.length) {
		out[k++] =
			(a[i] as number) <= (b[j] as number)
				? (a[i++] as number)
				: (b[j++] as number);
	}
	while (i < a.length) out[k++] = a[i++] as number;
	while (j < b.length) out[k++] = b[j++] as number;
	return out;
}

/**
 * Ascending lists as one ascending list, merged pairwise so each value is copied about log2(n)
 * times, rather than sorting the whole of them again.
 */
function mergeSorted(lists: Float64Array[]): Float64Array {
	let round = lists;
	while (round.length > 1) {
		const next: Float64Array[] = [];
		for (let i = 0; i < round.length; i += 2) {
			const left = round[i] as Float64Array;
			const right = round[i + 1];
			next.push(right === undefined ? left : mergeTwo(left, right));
		}
		round = next;
	}
	return round[0] as Float64Array;
}

function latencyCollector(t: RowTable): Collector<LatencyUsage> {
	const responses = new Float64Array(t.sourceNames.length);
	const timed = new Float64Array(t.sourceNames.length);
	const seen = new Uint8Array(t.sourceNames.length);
	// The durations of each model with at least one, by series id: a model with none leaves a
	// hole, which `forEach` skips.
	const durations: number[][] = [];
	const buckets = new Array<number>(LATENCY_BUCKET_BOUNDS_MS.length + 1).fill(
		0,
	);
	// The durations of the timed responses of each cache behaviour, by CACHE_BEHAVIORS index.
	const byCache: number[][] = CACHE_BEHAVIORS.map(() => []);
	return {
		add(i) {
			const source = t.source[i] as number;
			seen[source] = 1;
			responses[source] = (responses[source] as number) + 1;
			if (!((t.flags[i] as number) & TIMED)) return;
			timed[source] = (timed[source] as number) + 1;
			const series = t.series[i] as number;
			let values = durations[series];
			if (values === undefined) {
				values = [];
				durations[series] = values;
			}
			values.push(t.durationMs[i] as number);
			(buckets[latencyBucketIndex(t.durationMs[i] as number)] as number)++;
			const behavior = cacheBehavior(
				t.cacheRead[i] as number,
				t.cacheWrite[i] as number,
			);
			(byCache[CACHE_BEHAVIORS.indexOf(behavior)] as number[]).push(
				t.durationMs[i] as number,
			);
		},
		finish() {
			const sources: LatencySource[] = [];
			t.sourceNames.forEach((source, id) => {
				if (seen[id]) {
					sources.push({
						source,
						responses: responses[id] as number,
						timed: timed[id] as number,
					});
				}
			});
			const byModel: ModelLatency[] = [];
			const sortedLists: Float64Array[] = [];
			durations.forEach((values, id) => {
				const { provider, model } = t.seriesInfo[id] as SeriesInfo;
				// A typed array sorts numbers as numbers, without a comparator call per pair.
				const sorted = new Float64Array(values).sort();
				sortedLists.push(sorted);
				byModel.push({
					provider,
					model,
					responses: sorted.length,
					p50: percentile(sorted, 0.5),
					p95: percentile(sorted, 0.95),
					p99: percentile(sorted, 0.99),
				});
			});
			let overall: OverallLatency | null = null;
			if (sortedLists.length > 0) {
				const pooled = mergeSorted(sortedLists);
				overall = {
					responses: pooled.length,
					p50: percentile(pooled, 0.5),
					p95: percentile(pooled, 0.95),
					p99: percentile(pooled, 0.99),
				};
			}
			return {
				overall,
				buckets,
				byCacheBehavior: CACHE_BEHAVIORS.map((behavior, k) => {
					const sorted = new Float64Array(byCache[k] as number[]).sort();
					const none = sorted.length === 0;
					return {
						behavior,
						responses: sorted.length,
						p50: none ? 0 : percentile(sorted, 0.5),
						p95: none ? 0 : percentile(sorted, 0.95),
						p99: none ? 0 : percentile(sorted, 0.99),
					};
				}),
				sources: sources.sort((a, b) => a.source.localeCompare(b.source)),
				byModel: byModel.sort(
					(a, b) =>
						b.responses - a.responses ||
						a.provider.localeCompare(b.provider) ||
						a.model.localeCompare(b.model),
				),
			};
		},
	};
}

function projectsCollector(t: RowTable): Collector<ProjectTotals[]> {
	const count = t.projectNames.length;
	const responses = new Float64Array(count);
	const tokens = new Float64Array(count);
	const cost = new Float64Array(count);
	return {
		add(i) {
			const project = t.project[i] as number;
			responses[project] = (responses[project] as number) + 1;
			tokens[project] = (tokens[project] as number) + (t.tokens[i] as number);
			cost[project] = (cost[project] as number) + (t.notionalCost[i] as number);
		},
		finish() {
			const totals: ProjectTotals[] = [];
			t.projectNames.forEach((project, id) => {
				if (responses[id] === 0) return;
				totals.push({
					project,
					responses: responses[id] as number,
					tokens: tokens[id] as number,
					notionalCost: cost[id] as number,
				});
			});
			return totals.sort(
				(a, b) =>
					b.notionalCost - a.notionalCost ||
					b.tokens - a.tokens ||
					a.project.localeCompare(b.project),
			);
		},
	};
}

/** The costliest sessions of the window, and how many sessions the window had before the cut. */
type SessionsTop = { sessions: SessionTotals[]; count: number };

function sessionsCollector(
	t: RowTable,
	span: Span,
	source: number,
): Collector<SessionsTop> {
	const count = t.sessions.length;
	const responses = new Float64Array(count);
	const tokens = new Float64Array(count);
	const cost = new Float64Array(count);
	// When each session's earliest row, and its earliest row that names a folder, was made.
	const startAt = new Float64Array(count).fill(Number.POSITIVE_INFINITY);
	const projectAt = new Float64Array(count).fill(Number.POSITIVE_INFINITY);
	const project = new Int32Array(count);
	// The latest time seen in each session so far, and which sessions had a row arrive before one
	// already seen. A session whose rows come in time order (the usual case) is summed as they
	// arrive; one that does not is summed again in time order, so a session's cost is the same
	// whatever order its rows were read in - the sum of floats is not.
	const latest = new Float64Array(count).fill(Number.NEGATIVE_INFINITY);
	const outOfOrder = new Uint8Array(count);
	let anyOutOfOrder = false;
	return {
		add(i) {
			const session = t.session[i] as number;
			// Rows arrive in no particular order, so the earliest is tracked, not assumed. Of two at
			// the same moment the first to arrive stays.
			const madeAt = t.madeAt[i] as number;
			if (madeAt < (startAt[session] as number)) startAt[session] = madeAt;
			if (madeAt >= (latest[session] as number)) latest[session] = madeAt;
			else {
				outOfOrder[session] = 1;
				anyOutOfOrder = true;
			}
			if (
				(t.flags[i] as number) & HAS_PROJECT &&
				madeAt < (projectAt[session] as number)
			) {
				project[session] = t.project[i] as number;
				projectAt[session] = madeAt;
			}
			responses[session] = (responses[session] as number) + 1;
			tokens[session] = (tokens[session] as number) + (t.tokens[i] as number);
			cost[session] = (cost[session] as number) + (t.notionalCost[i] as number);
		},
		finish() {
			// The rows of the sessions that came in out of order, oldest first (of two at the same
			// moment, the first to arrive), summed afresh in that order.
			const sorted: number[] = [];
			if (anyOutOfOrder) {
				sweep(t, span, source, [
					{
						add(i) {
							if (outOfOrder[t.session[i] as number]) sorted.push(i);
						},
					},
				]);
				// A stable sort: of two rows at the same moment the first to arrive stays first.
				sorted.sort(
					(a, b) => (t.madeAt[a] as number) - (t.madeAt[b] as number),
				);
				for (const i of sorted) cost[t.session[i] as number] = 0;
				for (const i of sorted) {
					const session = t.session[i] as number;
					cost[session] =
						(cost[session] as number) + (t.notionalCost[i] as number);
				}
			}
			const seen: number[] = [];
			for (let session = 0; session < count; session++) {
				if ((responses[session] as number) > 0) seen.push(session);
			}
			const top = seen
				.sort(
					(a, b) =>
						(cost[b] as number) - (cost[a] as number) ||
						(tokens[b] as number) - (tokens[a] as number) ||
						(startAt[a] as number) - (startAt[b] as number) ||
						(t.sessions[a] as { sessionId: string }).sessionId.localeCompare(
							(t.sessions[b] as { sessionId: string }).sessionId,
						) ||
						(
							t.sourceNames[
								(t.sessions[a] as { source: number }).source
							] as string
						).localeCompare(
							t.sourceNames[
								(t.sessions[b] as { source: number }).source
							] as string,
						),
				)
				.slice(0, TOP_SESSIONS);
			// Which models each of the costliest used is found in a second pass over the table that
			// looks at only their rows: tracking every session's models would cost a lookup per row for
			// the thousands of sessions that are cut here. A row of a session that came in out of order
			// is left to the sorted rows, so its models are summed in time order too.
			const models = new Map<number, Map<number, ModelTotals>>(
				top.map((session) => [session, new Map()]),
			);
			const addModel = (i: number) => {
				const used = models.get(t.session[i] as number);
				if (used === undefined) return;
				const series = t.series[i] as number;
				let model = used.get(series);
				if (model === undefined) {
					const { provider, model: name } = t.seriesInfo[series] as SeriesInfo;
					model = {
						provider,
						model: name,
						notionalCost: 0,
						tokens: 0,
						unpricedTokens: 0,
						responses: 0,
					};
					used.set(series, model);
				}
				const total = t.tokens[i] as number;
				model.responses += 1;
				model.notionalCost += t.notionalCost[i] as number;
				model.tokens += total;
				if ((t.flags[i] as number) & UNPRICED) model.unpricedTokens += total;
			};
			sweep(t, span, source, [
				{
					add(i) {
						if (!outOfOrder[t.session[i] as number]) addModel(i);
					},
				},
			]);
			for (const i of sorted) addModel(i);
			const sessions = top.map((session): SessionTotals => {
				const { sessionId, source: from } = t.sessions[session] as {
					sessionId: string;
					source: number;
				};
				return {
					sessionId,
					source: t.sourceNames[from] as string,
					project: t.projectNames[project[session] as number] as string,
					start: new Date(startAt[session] as number).toISOString(),
					end: new Date(latest[session] as number).toISOString(),
					responses: responses[session] as number,
					tokens: tokens[session] as number,
					notionalCost: cost[session] as number,
					models: [
						...(models.get(session) as Map<number, ModelTotals>).values(),
					].sort(
						(a, b) =>
							b.notionalCost - a.notionalCost ||
							b.tokens - a.tokens ||
							b.responses - a.responses ||
							`${a.provider}/${a.model}`.localeCompare(
								`${b.provider}/${b.model}`,
							),
					),
				};
			});
			return { sessions, count: seen.length };
		},
	};
}

/** The rate card of each model with a response in the window, in the order its rows first appeared. */
function ratesCollector(t: RowTable): Collector<RateCard[]> {
	const seen = new Uint8Array(t.seriesInfo.length);
	return {
		add(i) {
			seen[t.series[i] as number] = 1;
		},
		finish() {
			return t.seriesInfo.flatMap((info, series) =>
				seen[series] === 1 ? [info.rateCard] : [],
			);
		},
	};
}

/** Row `i`'s six bucket counts added into `sums` at `at`: the five buckets, then the 1-hour cache writes. */
function addBuckets(sums: Float64Array, at: number, t: RowTable, i: number) {
	sums[at] = (sums[at] as number) + (t.input[i] as number);
	sums[at + 1] = (sums[at + 1] as number) + (t.output[i] as number);
	sums[at + 2] = (sums[at + 2] as number) + (t.reasoning[i] as number);
	sums[at + 3] = (sums[at + 3] as number) + (t.cacheRead[i] as number);
	sums[at + 4] = (sums[at + 4] as number) + (t.cacheWrite[i] as number);
	sums[at + 5] = (sums[at + 5] as number) + (t.cacheWrite1h[i] as number);
}

/** The buckets `addBuckets` summed at `at`; the 1-hour cache writes only when there are some. */
function bucketsAt(sums: Float64Array, at: number): PricedBuckets {
	const oneHour = sums[at + 5] as number;
	return {
		input: sums[at] as number,
		output: sums[at + 1] as number,
		reasoning: sums[at + 2] as number,
		cacheRead: sums[at + 3] as number,
		cacheWrite: sums[at + 4] as number,
		...(oneHour > 0 ? { cacheWrite1h: oneHour } : {}),
	};
}

/**
 * Each model's five buckets over its priced responses only (myusage-gow.52), for every model with
 * a response in the window, in the order its rows first appeared. A response flagged unpriced adds
 * nothing, whichever of its buckets had no rate. The buckets of the responses priced at a
 * long-context tier are also kept apart per threshold (myusage-gow.71), so that the page can bill
 * them at the tier's rates and the rest at the base rates.
 */
function pricedTokensCollector(t: RowTable): Collector<PricedTokens[]> {
	const seriesCount = t.seriesInfo.length;
	const seen = new Uint8Array(seriesCount);
	const sums = new Float64Array(seriesCount * 6);
	// Per series, its tiers' sums by threshold.
	const tierSums = new Map<number, Map<number, Float64Array>>();
	return {
		add(i) {
			const series = t.series[i] as number;
			seen[series] = 1;
			if ((t.flags[i] as number) & UNPRICED) return;
			addBuckets(sums, series * 6, t, i);
			const threshold = t.longContext[i] as number;
			if (threshold === 0) return;
			const ofSeries = tierSums.get(series) ?? new Map<number, Float64Array>();
			const tier = ofSeries.get(threshold) ?? new Float64Array(6);
			addBuckets(tier, 0, t, i);
			ofSeries.set(threshold, tier);
			tierSums.set(series, ofSeries);
		},
		finish() {
			return t.seriesInfo.flatMap(({ provider, model }, series) => {
				if (seen[series] !== 1) return [];
				const tiers = [...(tierSums.get(series) ?? [])]
					.sort(([a], [b]) => a - b)
					.map(([threshold, tier]) => ({
						threshold,
						...bucketsAt(tier, 0),
					}));
				return [
					{
						provider,
						model,
						...bucketsAt(sums, series * 6),
						...(tiers.length > 0 ? { tiers } : {}),
					},
				];
			});
		},
	};
}

function breakdownCollector(
	t: RowTable,
	{ dayCount, firstDay }: Span,
): Collector<UsageRow[]> {
	const seriesCount = t.seriesInfo.length;
	const labels: string[] = [];
	for (let index = 0; index < dayCount; index++)
		labels.push(dayLabel(firstDay + index));
	// One total per (source, model, day), found by `(source * seriesCount + series) * dayCount + day`.
	const byKey = new Map<number, UsageRow>();
	return {
		add(i, index) {
			const source = t.source[i] as number;
			const series = t.series[i] as number;
			const key = (source * seriesCount + series) * dayCount + index;
			let totals = byKey.get(key);
			if (totals === undefined) {
				const { provider, model } = t.seriesInfo[series] as SeriesInfo;
				totals = {
					day: labels[index] as string,
					source: t.sourceNames[source] as string,
					provider,
					model,
					responses: 0,
					input: 0,
					output: 0,
					cacheRead: 0,
					cacheWrite: 0,
					reasoning: 0,
					notionalCost: 0,
					unpricedTokens: 0,
				};
				byKey.set(key, totals);
			}
			totals.responses += 1;
			totals.input += t.input[i] as number;
			totals.output += t.output[i] as number;
			totals.cacheRead += t.cacheRead[i] as number;
			totals.cacheWrite += t.cacheWrite[i] as number;
			totals.reasoning += t.reasoning[i] as number;
			totals.notionalCost += t.notionalCost[i] as number;
			if ((t.flags[i] as number) & UNPRICED)
				totals.unpricedTokens += t.tokens[i] as number;
		},
		finish() {
			// Day first (a label's order is its day's), then source, provider and model. The few
			// combinations are ranked once, so the thousands of rows sort on two numbers.
			const ofPair = new Map<number, UsageRow>();
			for (const [key, totals] of byKey) {
				const pair = Math.floor(key / dayCount);
				if (!ofPair.has(pair)) ofPair.set(pair, totals);
			}
			const rank = new Map<number, number>();
			[...ofPair]
				.sort(
					([, a], [, b]) =>
						a.source.localeCompare(b.source) ||
						a.provider.localeCompare(b.provider) ||
						a.model.localeCompare(b.model),
				)
				.forEach(([pair], place) => {
					rank.set(pair, place);
				});
			return [...byKey]
				.map(([key, totals]) => ({
					totals,
					order:
						(key % dayCount) * rank.size +
						(rank.get(Math.floor(key / dayCount)) as number),
				}))
				.sort((a, b) => a.order - b.order)
				.map(({ totals }) => totals);
		},
	};
}

/**
 * Roll priced rows into daily buckets over a rolling window of local calendar days ending today,
 * split by model. One bucket per day in the window, oldest first, zero-filled for quiet days.
 * Tracked: myusage-4xu.5.
 */
export function aggregateDaily(
	rows: readonly PricedRow[] | RowTable,
	windowDays = 30,
	now: Date = new Date(),
): DayBucket[] {
	const span = spanOf(windowDays, now);
	return collectOne(rows, span, (t) => dailyCollector(t, span));
}

/**
 * The response count and each token bucket summed over the same rolling window of local calendar
 * days `aggregateDaily` covers (same bounds, same day arithmetic), for the Efficiency section.
 * Tracked: myusage-gow.4. Tool use (myusage-gow.19) is counted over only the responses of sources
 * that record tool calls (`toolsReported`), by tool name; opencode's rows are not in that basis.
 */
export function aggregateTokenMix(
	rows: readonly PricedRow[] | RowTable,
	windowDays = 30,
	now: Date = new Date(),
): TokenMix {
	return collectOne(rows, spanOf(windowDays, now), tokenMixCollector);
}

/**
 * Per day over the same rolling window `aggregateDaily` covers, how many responses came from
 * sources that record tool calls and how many of those called one, for the Efficiency chart
 * (myusage-gow.46). One entry per day, oldest first, zero-filled for quiet days.
 */
export function aggregateToolDays(
	rows: readonly PricedRow[] | RowTable,
	windowDays = 30,
	now: Date = new Date(),
): DayToolCounts[] {
	const span = spanOf(windowDays, now);
	return collectOne(rows, span, (t) => toolDaysCollector(t, span));
}

/**
 * Per-skill invocations, following responses and notional cost over the same rolling window
 * `aggregateDaily` covers, for the Skills section (myusage-gow.14). Only rows from sources that
 * record skills (`skillsReported`) can show one or form the coverage basis. Ordered by cost, then
 * invocations, then name, so equal skills keep a stable order.
 */
export function aggregateSkills(
	rows: readonly PricedRow[] | RowTable,
	windowDays: number,
	now: Date,
): SkillsUsage {
	return collectOne(rows, spanOf(windowDays, now), skillsCollector);
}

/**
 * Response times over the same rolling window `aggregateDaily` covers, for the Response latency
 * section (myusage-gow.15): p50, p95 and p99 of each model's durations, and per source how many
 * of its responses had one. A response with no duration is left out of the percentiles, never
 * counted as 0; a model is pooled across sources, since the figures are about the model.
 */
export function aggregateLatency(
	rows: readonly PricedRow[] | RowTable,
	windowDays: number,
	now: Date,
): LatencyUsage {
	return collectOne(rows, spanOf(windowDays, now), latencyCollector);
}

/**
 * Responses, tokens and notional cost per project over the same rolling window `aggregateDaily`
 * covers, for the Projects section (myusage-gow.17). A project is the folder path exactly as the
 * source recorded it; a response from a source with none is filed under "unknown". Ordered by
 * cost, then tokens, then path, so equal projects keep a stable order.
 */
export function aggregateProjects(
	rows: readonly PricedRow[] | RowTable,
	windowDays: number,
	now: Date,
): ProjectTotals[] {
	return collectOne(rows, spanOf(windowDays, now), projectsCollector);
}

/**
 * The window's costliest sessions over the same rolling window `aggregateDaily` covers, for the
 * Sessions section (myusage-gow.22): each is one source's session id, summed over only its
 * responses inside the window, so one that began earlier starts at its first response within it.
 * Its project is the folder of its earliest response that has one. Ordered by cost, then tokens,
 * then start, then id, then source, and cut to TOP_SESSIONS. Its models rank like the day drawer's
 * (cost, tokens, responses, then provider/model). Only ids, times, folders and counts are read.
 */
export function aggregateSessions(
	rows: readonly PricedRow[] | RowTable,
	windowDays: number,
	now: Date,
): SessionTotals[] {
	return collectOne(rows, spanOf(windowDays, now), sessionsCollector).sessions;
}

/**
 * Responses, the five token buckets and notional cost per day, source, provider and model over the same
 * rolling window `aggregateDaily` covers, for the CSV export (myusage-gow.18). Summed over its
 * rows these match the daily buckets' totals. Ordered by day (oldest first), then source,
 * provider and model, so an export of the same data is the same file.
 */
export function aggregateBreakdown(
	rows: readonly PricedRow[] | RowTable,
	windowDays: number,
	now: Date,
): UsageRow[] {
	const span = spanOf(windowDays, now);
	return collectOne(rows, span, (t) => breakdownCollector(t, span));
}

/** What the data route sends that is computed from the rows (the rest is about the scan). */
export type WindowAggregates = Pick<
	UsagePayload,
	| "days"
	| "toolDays"
	| "previous"
	| "previousByModel"
	| "rates"
	| "pricedTokens"
	| "efficiency"
	| "skills"
	| "latency"
	| "projects"
	| "sessions"
	| "sessionCount"
	| "breakdown"
>;

/**
 * Every section's figures for the window of `windowDays` days ending `now`, and the totals of
 * the window of the same length just before it, in all (for the tiles' change badges,
 * myusage-gow.3) and per model (for the By Model table's, myusage-gow.40), in one pass over the
 * table. The previous window counts only the responses made up to `previousStop` when one is
 * given (Today against yesterday by the same time, myusage-gow.83), and all of its days otherwise.
 * With a `source`, only that source's rows count; a name no row carries
 * counts them all, as the data route answers a stale or edited link. Each figure is the one its
 * own `aggregateX` gives.
 */
export function aggregateWindow(
	table: RowTable,
	windowDays: number,
	now: Date,
	source: string | null = null,
	previousStop?: Date,
): WindowAggregates {
	const span = spanOf(windowDays, now);
	const sourceId = source === null ? -1 : table.sourceNames.indexOf(source);
	const days = dailyCollector(table, span);
	const previous = previousCollector(table, windowDays, previousStop);
	const efficiency = tokenMixCollector(table);
	const toolDays = toolDaysCollector(table, span);
	const skills = skillsCollector(table);
	const latency = latencyCollector(table);
	const projects = projectsCollector(table);
	const sessionsTop = sessionsCollector(table, span, sourceId);
	const breakdown = breakdownCollector(table, span);
	const rates = ratesCollector(table);
	const pricedTokens = pricedTokensCollector(table);
	sweep(
		table,
		span,
		sourceId,
		[
			days,
			toolDays,
			efficiency,
			skills,
			latency,
			projects,
			sessionsTop,
			breakdown,
			rates,
			pricedTokens,
		],
		previous.add,
	);
	const earlier = previous.finish();
	const { sessions, count: sessionCount } = sessionsTop.finish();
	return {
		days: days.finish(),
		toolDays: toolDays.finish(),
		previous: earlier.total,
		previousByModel: earlier.byModel,
		rates: rates.finish(),
		pricedTokens: pricedTokens.finish(),
		efficiency: efficiency.finish(),
		skills: skills.finish(),
		latency: latency.finish(),
		projects: projects.finish(),
		sessions,
		sessionCount,
		breakdown: breakdown.finish(),
	};
}
