// Test support for the performance budget (myusage-gow.29): a year of heavy usage, generated the
// same way every time. 2,000 responses a day for 365 days (730,000 rows) across the three sources
// and fifteen models, with the shape real transcripts have - sessions, project folders, tool
// calls, skills, response times, a model no price table covers - so every aggregation does its
// real work. No clock, no Math.random: the same call always returns the same rows, so a timing
// that moves means the code moved, not the data.
import type { PricedRow } from "./pricing.js";
import type { RateCard } from "./usage-payload.js";

/** Days of usage in the fixture: one year. */
export const HEAVY_DAYS = 365;

/** Responses per day, across every source. */
export const HEAVY_RESPONSES_PER_DAY = 2_000;

/** Every row the fixture holds. */
export const HEAVY_ROW_COUNT = HEAVY_DAYS * HEAVY_RESPONSES_PER_DAY;

interface HeavyModel {
	provider: string;
	model: string;
	/** USD per million tokens, input side and output side; 0 for the one model with no rate. */
	rate: { input: number; output: number };
}

/** Fifteen (provider, model) pairs; the last has no published rate, so its rows are unpriced. */
export const HEAVY_MODELS: readonly HeavyModel[] = [
	{
		provider: "anthropic",
		model: "claude-opus-4-5",
		rate: { input: 15, output: 75 },
	},
	{
		provider: "anthropic",
		model: "claude-sonnet-4-5",
		rate: { input: 3, output: 15 },
	},
	{
		provider: "anthropic",
		model: "claude-haiku-4-5",
		rate: { input: 1, output: 5 },
	},
	{
		provider: "anthropic",
		model: "claude-opus-4-1",
		rate: { input: 15, output: 75 },
	},
	{ provider: "openai", model: "gpt-5", rate: { input: 1.25, output: 10 } },
	{
		provider: "openai",
		model: "gpt-5-codex",
		rate: { input: 1.25, output: 10 },
	},
	{ provider: "openai", model: "gpt-5-mini", rate: { input: 0.25, output: 2 } },
	{ provider: "openai", model: "o4-mini", rate: { input: 1.1, output: 4.4 } },
	{
		provider: "google",
		model: "gemini-2.5-pro",
		rate: { input: 1.25, output: 10 },
	},
	{
		provider: "google",
		model: "gemini-2.5-flash",
		rate: { input: 0.3, output: 2.5 },
	},
	{
		provider: "amazon-bedrock",
		model: "anthropic.claude-sonnet-4",
		rate: { input: 3, output: 15 },
	},
	{
		provider: "openrouter",
		model: "deepseek/deepseek-chat",
		rate: { input: 0.27, output: 1.1 },
	},
	{
		provider: "openrouter",
		model: "qwen/qwen3-coder",
		rate: { input: 0.3, output: 1.2 },
	},
	{
		provider: "xai",
		model: "grok-code-fast-1",
		rate: { input: 0.2, output: 1.5 },
	},
	{
		provider: "local",
		model: "workstation-llm",
		rate: { input: 0, output: 0 },
	},
];

interface HeavySource {
	name: string;
	/** Share of each day's responses, out of 100. */
	share: number;
	/** Indices into HEAVY_MODELS this source's responses are spread over. */
	models: readonly number[];
	/** Sessions it opens a day. */
	sessions: number;
	reasoningUnreported: boolean;
	records: { tools: boolean; skills: boolean };
}

const SOURCES: readonly [HeavySource, HeavySource, HeavySource] = [
	{
		name: "opencode",
		share: 40,
		models: [0, 1, 4, 6, 8, 9, 10, 11, 12, 13, 14],
		sessions: 14,
		reasoningUnreported: false,
		records: { tools: false, skills: false },
	},
	{
		name: "claude",
		share: 40,
		models: [0, 1, 2, 3],
		sessions: 12,
		reasoningUnreported: true,
		records: { tools: true, skills: true },
	},
	{
		name: "codex",
		share: 20,
		models: [4, 5, 6, 7],
		sessions: 8,
		reasoningUnreported: false,
		records: { tools: true, skills: false },
	},
];

/** Where, out of 100, a day's responses stop being the first source's and the second's. */
const SHARE_BOUNDS = [
	SOURCES[0].share,
	SOURCES[0].share + SOURCES[1].share,
] as const;

const TOOLS = [
	"Read",
	"Edit",
	"Write",
	"Bash",
	"Grep",
	"Glob",
	"Task",
	"WebFetch",
	"TodoWrite",
	"NotebookEdit",
	"shell",
	"apply_patch",
	"update_plan",
	"view_image",
] as const;
const SKILLS = ["deslop", "dataviz", "loop", "review", "run", "init"] as const;
const PROJECT_COUNT = 40;

/** One of `list`, chosen by `unit`, a number from the generator (0 up to, never including, 1). */
function choose<T>(list: readonly T[], unit: number): T {
	return list[Math.floor(unit * list.length)] as T;
}

/** A small, fast, seedable generator (mulberry32): the whole fixture's only source of variety. */
function generator(seed: number): () => number {
	let state = seed >>> 0;
	return () => {
		state = (state + 0x6d2b79f5) >>> 0;
		let t = state;
		t = Math.imul(t ^ (t >>> 15), t | 1);
		t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
		return ((t ^ (t >>> 14)) >>> 0) / 4_294_967_296;
	};
}

/**
 * The year's rows, the last of them on `lastDay`'s local calendar day, oldest first. Each row is
 * already priced (the fixture stands in for the scan and the price table, not for what is
 * measured). Built once per call: 730,000 rows are a few hundred megabytes, so a test builds them
 * once and shares them.
 */
export function heavyYearRows(lastDay: Date): PricedRow[] {
	const next = generator(29);
	const rows: PricedRow[] = [];
	// One rate card per model, shared by every row of it, as the pricing pass shares it.
	const cards = new Map<HeavyModel, RateCard>(
		HEAVY_MODELS.map((m) => {
			const noRate = m.rate.input === 0 && m.rate.output === 0;
			return [
				m,
				{
					provider: m.provider,
					model: m.model,
					rates: noRate
						? null
						: {
								input: m.rate.input,
								output: m.rate.output,
								cacheRead: m.rate.input * 0.1,
								cacheWrite: m.rate.input,
								reasoning: null,
							},
					tableKey: noRate ? null : m.model,
					listPrice: false,
					overridden: false,
				},
			];
		}),
	);
	for (let back = HEAVY_DAYS - 1; back >= 0; back--) {
		const midnight = new Date(
			lastDay.getFullYear(),
			lastDay.getMonth(),
			lastDay.getDate() - back,
		).getTime();
		const dayKey = Math.round(midnight / 86_400_000);
		for (let n = 0; n < HEAVY_RESPONSES_PER_DAY; n++) {
			const pick = (n * 100) / HEAVY_RESPONSES_PER_DAY;
			const source =
				pick < SHARE_BOUNDS[0]
					? SOURCES[0]
					: pick < SHARE_BOUNDS[1]
						? SOURCES[1]
						: SOURCES[2];
			const picked = HEAVY_MODELS[choose(source.models, next())] as HeavyModel;
			const { provider, model, rate } = picked;
			const session = Math.floor(next() * source.sessions);
			const input = Math.floor(next() * 4_000);
			const output = Math.floor(next() * 2_000);
			const reasoning = source.reasoningUnreported
				? 0
				: Math.floor(next() * 600);
			const cacheRead = Math.floor(next() * 60_000);
			const cacheWrite = Math.floor(next() * 3_000);
			const unpriced = rate.input === 0 && rate.output === 0;
			const row: PricedRow = {
				source: source.name,
				provider,
				model,
				// Up to 22h past midnight, so a daylight-saving shift never moves it to another day.
				timestamp: new Date(midnight + Math.floor(next() * 22 * 3_600_000)),
				sessionId: `${source.name}-${dayKey}-${session}`,
				messageId: `${source.name}-${dayKey}-${n}`,
				project: `/home/dev/work/project-${Math.floor(next() * PROJECT_COUNT)}`,
				tokens: { input, output, reasoning, cacheRead, cacheWrite },
				notionalCost: unpriced
					? 0
					: ((input + cacheWrite) * rate.input +
							cacheRead * rate.input * 0.1 +
							(output + reasoning) * rate.output) /
						1_000_000,
				unpriced,
				rateCard: cards.get(picked) as RateCard,
			};
			if (next() < 0.9) row.durationMs = 500 + Math.floor(next() * 60_000);
			if (source.reasoningUnreported) row.reasoningUnreported = true;
			if (source.records.skills) {
				row.skillsReported = true;
				if (next() < 0.3) {
					row.skill = choose(SKILLS, next());
				}
				if (next() < 0.05) {
					row.skillInvocations = [choose(SKILLS, next())];
				}
			}
			if (source.records.tools) {
				row.toolsReported = true;
				const calls = Math.floor(next() * 4);
				if (calls > 0) {
					row.toolCalls = Array.from({ length: calls }, () =>
						choose(TOOLS, next()),
					);
				}
			}
			rows.push(row);
		}
	}
	return rows;
}
