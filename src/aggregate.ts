import { percentile } from "./percentile.js";
import type { PricedRow } from "./pricing.js";
import {
	type DayBucket,
	type LatencySource,
	type LatencyUsage,
	type ModelLatency,
	type ModelTotals,
	type ProjectTotals,
	type SessionTotals,
	type SkillsUsage,
	type SkillTotals,
	TOP_SESSIONS,
	type TokenMix,
	type ToolCount,
	UNKNOWN_PROJECT,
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

/**
 * Roll priced rows into daily buckets over a rolling window of local calendar days ending today,
 * split by model. One bucket per day in the window, oldest first, zero-filled for quiet days.
 * Tracked: myusage-4xu.5.
 */
export function aggregateDaily(
	rows: PricedRow[],
	windowDays = 30,
	now: Date = new Date(),
): DayBucket[] {
	const lastDay = dayNumber(now);
	const firstDay = lastDay - (windowDays - 1);

	const days = new Map<number, DayBucket>();
	for (let day = firstDay; day <= lastDay; day++) {
		days.set(day, {
			day: dayLabel(day),
			byModel: {},
			// No prototype, so any name is safe as a key: "__proto__" or "constructor" is just a key here.
			bySource: Object.create(null),
			notionalCost: 0,
			tokens: 0,
			responses: 0,
			tokenBuckets: {
				input: 0,
				output: 0,
				reasoning: 0,
				cacheRead: 0,
				cacheWrite: 0,
			},
		});
	}

	for (const row of rows) {
		const bucket = days.get(dayNumber(row.timestamp));
		if (!bucket) continue;

		const tokens = tokenTotal(row.tokens);
		bucket.responses += 1;
		bucket.tokens += tokens;
		bucket.notionalCost += row.notionalCost;
		bucket.tokenBuckets.input += row.tokens.input;
		bucket.tokenBuckets.output += row.tokens.output;
		bucket.tokenBuckets.reasoning += row.tokens.reasoning;
		bucket.tokenBuckets.cacheRead += row.tokens.cacheRead;
		bucket.tokenBuckets.cacheWrite += row.tokens.cacheWrite;

		let source = bucket.bySource[row.source];
		if (!source) {
			source = { notionalCost: 0, tokens: 0, responses: 0 };
			bucket.bySource[row.source] = source;
		}
		source.responses += 1;
		source.notionalCost += row.notionalCost;
		source.tokens += tokens;

		const key = seriesKey(row.provider, row.model);
		let series = bucket.byModel[key];
		if (!series) {
			series = {
				provider: row.provider,
				model: row.model,
				notionalCost: 0,
				tokens: 0,
				unpricedTokens: 0,
				responses: 0,
			};
			bucket.byModel[key] = series;
		}
		series.responses += 1;
		series.notionalCost += row.notionalCost;
		series.tokens += tokens;
		if (row.unpriced) series.unpricedTokens += tokens;
		if (row.overridden) series.overridden = true;
	}

	return [...days.values()];
}

/**
 * The response count and each token bucket summed over the same rolling window of local calendar
 * days `aggregateDaily` covers (same bounds, same day arithmetic), for the Efficiency section.
 * Tracked: myusage-gow.4. Tool use (myusage-gow.19) is counted over only the responses of sources
 * that record tool calls (`toolsReported`), by tool name; opencode's rows are not in that basis.
 */
export function aggregateTokenMix(
	rows: PricedRow[],
	windowDays = 30,
	now: Date = new Date(),
): TokenMix {
	const lastDay = dayNumber(now);
	const firstDay = lastDay - (windowDays - 1);
	const mix: TokenMix = {
		responses: 0,
		input: 0,
		output: 0,
		reasoning: 0,
		reasoningReportedOutput: 0,
		reasoningReportedResponses: 0,
		cacheRead: 0,
		cacheWrite: 0,
		toolReportingResponses: 0,
		toolUsingResponses: 0,
		toolCalls: [],
	};
	const calls = new Map<string, number>();
	for (const row of rows) {
		const day = dayNumber(row.timestamp);
		if (day < firstDay || day > lastDay) continue;
		mix.responses += 1;
		mix.input += row.tokens.input;
		mix.output += row.tokens.output;
		mix.reasoning += row.tokens.reasoning;
		if (!row.reasoningUnreported) {
			mix.reasoningReportedResponses += 1;
			mix.reasoningReportedOutput += row.tokens.output;
		}
		mix.cacheRead += row.tokens.cacheRead;
		mix.cacheWrite += row.tokens.cacheWrite;
		if (!row.toolsReported) continue;
		mix.toolReportingResponses += 1;
		const called = row.toolCalls ?? [];
		if (called.length === 0) continue;
		mix.toolUsingResponses += 1;
		for (const tool of called) calls.set(tool, (calls.get(tool) ?? 0) + 1);
	}
	mix.toolCalls = [...calls].map(
		([tool, count]): ToolCount => ({ tool, calls: count }),
	);
	mix.toolCalls.sort(
		(a, b) => b.calls - a.calls || a.tool.localeCompare(b.tool),
	);
	return mix;
}

/**
 * Per-skill invocations, following responses and notional cost over the same rolling window
 * `aggregateDaily` covers, for the Skills section (myusage-gow.14). Only rows from sources that
 * record skills (`skillsReported`) can show one or form the coverage basis. Ordered by cost, then
 * invocations, then name, so equal skills keep a stable order.
 */
export function aggregateSkills(
	rows: PricedRow[],
	windowDays: number,
	now: Date,
): SkillsUsage {
	const lastDay = dayNumber(now);
	const firstDay = lastDay - (windowDays - 1);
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
	for (const row of rows) {
		const day = dayNumber(row.timestamp);
		if (day < firstDay || day > lastDay || !row.skillsReported) continue;
		reportingResponses += 1;
		for (const skill of row.skillInvocations ?? [])
			entry(skill).invocations += 1;
		if (row.skill !== undefined) {
			const totals = entry(row.skill);
			totals.responses += 1;
			totals.notionalCost += row.notionalCost;
		}
	}
	return {
		reportingResponses,
		bySkill: [...bySkill.values()].sort(
			(a, b) =>
				b.notionalCost - a.notionalCost ||
				b.invocations - a.invocations ||
				a.skill.localeCompare(b.skill),
		),
	};
}

/**
 * Response times over the same rolling window `aggregateDaily` covers, for the Response latency
 * section (myusage-gow.15): p50, p95 and p99 of each model's durations, and per source how many
 * of its responses had one. A response with no duration is left out of the percentiles, never
 * counted as 0; a model is pooled across sources, since the figures are about the model.
 */
export function aggregateLatency(
	rows: PricedRow[],
	windowDays: number,
	now: Date,
): LatencyUsage {
	const lastDay = dayNumber(now);
	const firstDay = lastDay - (windowDays - 1);
	const sources = new Map<string, LatencySource>();
	const durations = new Map<
		string,
		{ provider: string; model: string; sorted: number[] }
	>();
	for (const row of rows) {
		const day = dayNumber(row.timestamp);
		if (day < firstDay || day > lastDay) continue;
		let source = sources.get(row.source);
		if (!source) {
			source = { source: row.source, responses: 0, timed: 0 };
			sources.set(row.source, source);
		}
		source.responses += 1;
		if (row.durationMs === undefined) continue;
		source.timed += 1;
		const key = seriesKey(row.provider, row.model);
		let model = durations.get(key);
		if (!model) {
			model = { provider: row.provider, model: row.model, sorted: [] };
			durations.set(key, model);
		}
		model.sorted.push(row.durationMs);
	}
	const byModel: ModelLatency[] = [...durations.values()].map((entry) => {
		const sorted = entry.sorted.sort((a, b) => a - b);
		return {
			provider: entry.provider,
			model: entry.model,
			responses: sorted.length,
			p50: percentile(sorted, 0.5),
			p95: percentile(sorted, 0.95),
			p99: percentile(sorted, 0.99),
		};
	});
	return {
		sources: [...sources.values()].sort((a, b) =>
			a.source.localeCompare(b.source),
		),
		byModel: byModel.sort(
			(a, b) =>
				b.responses - a.responses ||
				a.provider.localeCompare(b.provider) ||
				a.model.localeCompare(b.model),
		),
	};
}

/**
 * Responses, tokens and notional cost per project over the same rolling window `aggregateDaily`
 * covers, for the Projects section (myusage-gow.17). A project is the folder path exactly as the
 * source recorded it; a response from a source with none is filed under "unknown". Ordered by
 * cost, then tokens, then path, so equal projects keep a stable order.
 */
export function aggregateProjects(
	rows: PricedRow[],
	windowDays: number,
	now: Date,
): ProjectTotals[] {
	const lastDay = dayNumber(now);
	const firstDay = lastDay - (windowDays - 1);
	const byProject = new Map<string, ProjectTotals>();
	for (const row of rows) {
		const day = dayNumber(row.timestamp);
		if (day < firstDay || day > lastDay) continue;
		const project = row.project ?? UNKNOWN_PROJECT;
		let totals = byProject.get(project);
		if (!totals) {
			totals = { project, responses: 0, tokens: 0, notionalCost: 0 };
			byProject.set(project, totals);
		}
		totals.responses += 1;
		totals.tokens += tokenTotal(row.tokens);
		totals.notionalCost += row.notionalCost;
	}
	return [...byProject.values()].sort(
		(a, b) =>
			b.notionalCost - a.notionalCost ||
			b.tokens - a.tokens ||
			a.project.localeCompare(b.project),
	);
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
	rows: PricedRow[],
	windowDays: number,
	now: Date,
): SessionTotals[] {
	const lastDay = dayNumber(now);
	const firstDay = lastDay - (windowDays - 1);
	const inWindow = rows
		.filter((row) => {
			const day = dayNumber(row.timestamp);
			return day >= firstDay && day <= lastDay;
		})
		.sort((a, b) => a.timestamp.getTime() - b.timestamp.getTime());
	const bySession = new Map<
		string,
		SessionTotals & { byModel: Map<string, ModelTotals> }
	>();
	for (const row of inWindow) {
		const key = `${row.source}\u0000${row.sessionId}`;
		let session = bySession.get(key);
		if (!session) {
			session = {
				sessionId: row.sessionId,
				source: row.source,
				project: UNKNOWN_PROJECT,
				start: row.timestamp.toISOString(),
				responses: 0,
				tokens: 0,
				notionalCost: 0,
				models: [],
				byModel: new Map(),
			};
			bySession.set(key, session);
		}
		if (session.project === UNKNOWN_PROJECT && row.project !== undefined)
			session.project = row.project;
		const tokens = tokenTotal(row.tokens);
		session.responses += 1;
		session.tokens += tokens;
		session.notionalCost += row.notionalCost;
		const modelKey = seriesKey(row.provider, row.model);
		let model = session.byModel.get(modelKey);
		if (!model) {
			model = {
				provider: row.provider,
				model: row.model,
				notionalCost: 0,
				tokens: 0,
				unpricedTokens: 0,
				responses: 0,
			};
			session.byModel.set(modelKey, model);
		}
		model.responses += 1;
		model.notionalCost += row.notionalCost;
		model.tokens += tokens;
		if (row.unpriced) model.unpricedTokens += tokens;
	}
	return [...bySession.values()]
		.sort(
			(a, b) =>
				b.notionalCost - a.notionalCost ||
				b.tokens - a.tokens ||
				a.start.localeCompare(b.start) ||
				a.sessionId.localeCompare(b.sessionId) ||
				a.source.localeCompare(b.source),
		)
		.slice(0, TOP_SESSIONS)
		.map(({ byModel, ...session }) => ({
			...session,
			models: [...byModel.values()].sort(
				(a, b) =>
					b.notionalCost - a.notionalCost ||
					b.tokens - a.tokens ||
					b.responses - a.responses ||
					`${a.provider}/${a.model}`.localeCompare(`${b.provider}/${b.model}`),
			),
		}));
}

/**
 * Responses, the five token buckets and notional cost per day, source, provider and model over the same
 * rolling window `aggregateDaily` covers, for the CSV export (myusage-gow.18). Summed over its
 * rows these match the daily buckets' totals. Ordered by day (oldest first), then source,
 * provider and model, so an export of the same data is the same file.
 */
export function aggregateBreakdown(
	rows: PricedRow[],
	windowDays: number,
	now: Date,
): UsageRow[] {
	const lastDay = dayNumber(now);
	const firstDay = lastDay - (windowDays - 1);
	const byKey = new Map<string, UsageRow>();
	for (const row of rows) {
		const day = dayNumber(row.timestamp);
		if (day < firstDay || day > lastDay) continue;
		const label = dayLabel(day);
		const key = `${label}\u0000${row.source}\u0000${seriesKey(row.provider, row.model)}`;
		let totals = byKey.get(key);
		if (!totals) {
			totals = {
				day: label,
				source: row.source,
				provider: row.provider,
				model: row.model,
				responses: 0,
				input: 0,
				output: 0,
				cacheRead: 0,
				cacheWrite: 0,
				reasoning: 0,
				notionalCost: 0,
			};
			byKey.set(key, totals);
		}
		totals.responses += 1;
		totals.input += row.tokens.input;
		totals.output += row.tokens.output;
		totals.cacheRead += row.tokens.cacheRead;
		totals.cacheWrite += row.tokens.cacheWrite;
		totals.reasoning += row.tokens.reasoning;
		totals.notionalCost += row.notionalCost;
	}
	return [...byKey.values()].sort(
		(a, b) =>
			a.day.localeCompare(b.day) ||
			a.source.localeCompare(b.source) ||
			a.provider.localeCompare(b.provider) ||
			a.model.localeCompare(b.model),
	);
}
