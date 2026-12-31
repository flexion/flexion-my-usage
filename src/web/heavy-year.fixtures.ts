// Test support for the page's performance budget (myusage-gow.29): the payload the data route
// answers with for a custom range of a year of heavy usage - 2,000 responses a day for 365 days
// across three sources and fifteen models (see src/heavy-year.fixtures.ts, which generates the
// rows the server side aggregates). Built directly in the wire shape, with no Node import, so it
// type-checks under this directory's DOM-only tsconfig. Deterministic: no clock, no randomness.
import type {
	DayBucket,
	ModelTotals,
	PricedTokens,
	RateCard,
	SourceTotals,
	UsagePayload,
	UsageRow,
} from "../usage-payload";
import { cacheLatency } from "./lib/latency.fixtures.js";

export const HEAVY_FIRST_DAY = new Date(2025, 5, 16);
export const HEAVY_DAY_COUNT = 365;

const SOURCES = [
	{
		name: "opencode",
		share: 800,
		models: [0, 1, 4, 6, 8, 9, 10, 11, 12, 13, 14],
	},
	{ name: "claude", share: 800, models: [0, 1, 2, 3] },
	{ name: "codex", share: 400, models: [4, 5, 6, 7] },
] as const;

const MODELS = [
	["anthropic", "claude-opus-4-5"],
	["anthropic", "claude-sonnet-4-5"],
	["anthropic", "claude-haiku-4-5"],
	["anthropic", "claude-opus-4-1"],
	["openai", "gpt-5"],
	["openai", "gpt-5-codex"],
	["openai", "gpt-5-mini"],
	["openai", "o4-mini"],
	["google", "gemini-2.5-pro"],
	["google", "gemini-2.5-flash"],
	["amazon-bedrock", "anthropic.claude-sonnet-4"],
	["openrouter", "deepseek/deepseek-chat"],
	["openrouter", "qwen/qwen3-coder"],
	["xai", "grok-code-fast-1"],
	["local", "workstation-llm"],
] as const;

function label(date: Date): string {
	const pad = (n: number) => String(n).padStart(2, "0");
	return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}`;
}

/** A varying but repeatable share of a day's figures: 0.5 to 1.5, by day and model. */
function wobble(day: number, model: number): number {
	return 0.5 + ((day * 31 + model * 17) % 100) / 100;
}

function buildDays(): {
	days: DayBucket[];
	breakdown: UsageRow[];
	pricedTokens: PricedTokens[];
	rates: RateCard[];
} {
	const days: DayBucket[] = [];
	const breakdown: UsageRow[] = [];
	// Each priced model's tokens over the year, and the rate card they were priced at (every
	// bucket at (m + 1) / 2 dollars a million, as the model cost below is made).
	const priced = new Map<number, PricedTokens>();
	const rates: RateCard[] = [];
	for (let d = 0; d < HEAVY_DAY_COUNT; d++) {
		const date = new Date(
			HEAVY_FIRST_DAY.getFullYear(),
			HEAVY_FIRST_DAY.getMonth(),
			HEAVY_FIRST_DAY.getDate() + d,
		);
		const byModel: Record<string, ModelTotals> = {};
		const bySource: Record<string, SourceTotals> = {};
		const buckets = {
			input: 0,
			output: 0,
			reasoning: 0,
			cacheRead: 0,
			cacheWrite: 0,
		};
		let cost = 0;
		let tokens = 0;
		for (const source of SOURCES) {
			const totals: SourceTotals = {
				notionalCost: 0,
				tokens: 0,
				responses: source.share,
			};
			for (const m of source.models) {
				const [provider, model] = MODELS[m] as readonly [string, string];
				const responses = Math.round(source.share / source.models.length);
				const k = wobble(d, m);
				const unpriced = m === 14;
				const input = Math.round(2_000 * responses * k);
				const output = Math.round(1_000 * responses * k);
				const reasoning =
					source.name === "claude" ? 0 : Math.round(300 * responses * k);
				const cacheRead = Math.round(30_000 * responses * k);
				const cacheWrite = Math.round(1_500 * responses * k);
				const modelTokens = input + output + reasoning + cacheRead + cacheWrite;
				const modelCost = unpriced ? 0 : (modelTokens * (m + 1)) / 2_000_000;
				const key = `${provider}\u0000${model}`;
				if (!unpriced) {
					const sum = priced.get(m) ?? {
						provider,
						model,
						input: 0,
						output: 0,
						reasoning: 0,
						cacheRead: 0,
						cacheWrite: 0,
					};
					sum.input += input;
					sum.output += output;
					sum.reasoning += reasoning;
					sum.cacheRead += cacheRead;
					sum.cacheWrite += cacheWrite;
					priced.set(m, sum);
				}
				const existing = byModel[key];
				byModel[key] = {
					provider,
					model,
					notionalCost: (existing?.notionalCost ?? 0) + modelCost,
					tokens: (existing?.tokens ?? 0) + modelTokens,
					unpricedTokens:
						(existing?.unpricedTokens ?? 0) + (unpriced ? modelTokens : 0),
					responses: (existing?.responses ?? 0) + responses,
				};
				totals.notionalCost += modelCost;
				totals.tokens += modelTokens;
				cost += modelCost;
				tokens += modelTokens;
				buckets.input += input;
				buckets.output += output;
				buckets.reasoning += reasoning;
				buckets.cacheRead += cacheRead;
				buckets.cacheWrite += cacheWrite;
				breakdown.push({
					day: label(date),
					source: source.name,
					provider,
					model,
					responses,
					input,
					output,
					cacheRead,
					cacheWrite,
					reasoning,
					notionalCost: modelCost,
					unpricedTokens: unpriced ? modelTokens : 0,
				});
			}
			bySource[source.name] = totals;
		}
		days.push({
			day: label(date),
			byModel,
			bySource,
			notionalCost: cost,
			tokens,
			responses: 2_000,
			tokenBuckets: buckets,
		});
	}
	for (const [m, [provider, model]] of MODELS.entries()) {
		const rate = (m + 1) / 2;
		rates.push({
			provider,
			model,
			rates:
				m === 14
					? null
					: {
							input: rate,
							output: rate,
							cacheRead: rate,
							cacheWrite: rate,
							reasoning: null,
						},
			tableKey: m === 14 ? null : model,
			listPrice: false,
			overridden: false,
		});
	}
	return { days, breakdown, pricedTokens: [...priced.values()], rates };
}

/** The payload for the year, the way the data route sends it. Built once per call. */
export function heavyYearPayload(): UsagePayload {
	const { days, breakdown, pricedTokens, rates } = buildDays();
	const total = days.reduce((n, day) => n + day.responses, 0);
	const latencySources = SOURCES.map((s, i) => ({
		source: s.name,
		responses: s.share * HEAVY_DAY_COUNT,
		timed: Math.round(s.share * HEAVY_DAY_COUNT * (0.9 - i * 0.01)),
	}));
	const projects = Array.from({ length: 40 }, (_, i) => ({
		project: `/home/dev/work/project-${i}`,
		responses: Math.round(total / 40),
		tokens: 90_000_000 - i * 1_000_000,
		notionalCost: 900 - i * 10,
	}));
	return {
		days,
		// 60% of each day's responses come from sources that record tools, and 40% of all call one.
		toolDays: days.map((d) => ({
			day: d.day,
			toolReportingResponses: Math.round(d.responses * 0.6),
			toolUsingResponses: Math.round(d.responses * 0.4),
		})),
		previous: { notionalCost: 0, tokens: 0, responses: 0 },
		previousByModel: [],
		rates,
		pricedTokens,
		efficiency: {
			responses: total,
			input: total * 2_000,
			output: total * 1_000,
			reasoning: Math.round(total * 150),
			reasoningReportedOutput: Math.round(total * 600),
			reasoningReportedResponses: Math.round(total * 0.6),
			cacheRead: total * 30_000,
			cacheWrite: total * 1_500,
			toolReportingResponses: Math.round(total * 0.6),
			toolUsingResponses: Math.round(total * 0.4),
			toolCalls: ["Read", "Edit", "Write", "Bash", "Grep", "Glob", "Task"].map(
				(tool, i) => ({
					tool,
					calls: 400_000 - i * 50_000,
				}),
			),
		},
		skills: {
			reportingResponses: Math.round(total * 0.4),
			bySkill: ["deslop", "dataviz", "loop", "review", "run", "init"].map(
				(skill, i) => ({
					skill,
					invocations: 900 - i * 100,
					responses: 20_000 - i * 2_000,
					notionalCost: 500 - i * 60,
				}),
			),
		},
		latency: {
			sources: latencySources,
			byModel: MODELS.map(([provider, model], i) => ({
				provider,
				model,
				responses: 40_000 - i * 1_000,
				p50: 20_000 + i * 100,
				p95: 45_000 + i * 100,
				p99: 58_000 + i * 100,
			})),
			overall: {
				responses: latencySources.reduce((n, entry) => n + entry.timed, 0),
				p50: 30_500,
				p95: 57_000,
				p99: 59_500,
			},
			// Every timed response is counted in the 40 to 80 s bucket: a single full bar, whatever the
			// percentiles above say.
			buckets: [
				0,
				0,
				0,
				0,
				0,
				latencySources.reduce((n, entry) => n + entry.timed, 0),
				0,
			],
			// Every timed response is a cache hit.
			byCacheBehavior: cacheLatency({
				hit: {
					responses: latencySources.reduce((n, entry) => n + entry.timed, 0),
					p50: 30_500,
					p95: 57_000,
					p99: 59_500,
				},
			}),
		},
		projects,
		// The ten costliest of a year of sessions.
		sessionCount: 143,
		sessions: Array.from({ length: 10 }, (_, i) => ({
			sessionId: `claude-session-${i}`,
			source: "claude",
			project: `/home/dev/work/project-${i}`,
			start: new Date(2026, 0, 5 + i, 9).toISOString(),
			end: new Date(2026, 0, 5 + i, 17, 30).toISOString(),
			responses: 600 - i * 20,
			tokens: 40_000_000 - i * 1_000_000,
			notionalCost: 300 - i * 10,
			models: [
				{
					provider: "anthropic",
					model: "claude-opus-4-5",
					notionalCost: 200 - i * 5,
					tokens: 30_000_000,
					unpricedTokens: 0,
					responses: 400,
				},
			],
		})),
		breakdown,
		sources: SOURCES.map((s) => s.name),
		planMonthlyPrice: 200,
		skipped: { skipped: 0, total: 3 },
		oldestDays: {},
		timeZone: "UTC",
		reading: { newest: {}, skipped: 0, total: 3 },
	};
}
