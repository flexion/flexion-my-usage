import { afterEach, beforeEach, describe, expect, it } from "vitest";
import {
	aggregateBreakdown,
	aggregateDaily,
	aggregateLatency,
	aggregateProjects,
	aggregateSessions,
	aggregateSkills,
	aggregateTokenMix,
	aggregateToolDays,
	aggregateWindow,
	type DayBucket,
	type ModelTotals,
	tabulate,
} from "./aggregate.js";
import { percentile } from "./percentile.js";
import { FIRST_PARTY_FALLBACK_LABEL, type PricedRow } from "./pricing.js";
import { periodTotals, TOP_SESSIONS, unpricedModels } from "./usage-payload.js";
import {
	previousPeriodStop,
	previousWindowEnd,
	windowSpan,
} from "./usage-window.js";
import { cacheLatency } from "./web/lib/latency.fixtures.js";

// Every test runs in one fixed zone that observes daylight saving, never the machine's own. On a
// UTC runner local days and UTC days coincide, so a bucketing that wrongly used UTC days would
// pass; in New York the two differ for most of the day.
//
// Fixtures are LOCAL wall-clock times (never epoch ms or UTC strings), so each names the same
// calendar day in whichever zone the test runs in.
const ZONE = "America/New_York";

// process.env.TZ is process-global, so each test sets it and puts it back: nothing leaks to the
// next test and nothing relies on the runner isolating files. It only takes effect in a process
// that owns its environment (vitest's default forks pool; worker threads ignore it). The guard
// turns a runner that ignores it into a failure in every test, not a vacuous pass.
//
// Reviewed: this guard is the fix that belongs here. Pinning `pool: "forks"` so a misconfigured
// runner can never reach the wrong pool in the first place is a vitest.config.ts change, out of
// this file's scope (tracked separately as myusage-40s).
let ambientTz: string | undefined;
beforeEach(() => {
	ambientTz = process.env.TZ;
	process.env.TZ = ZONE;
	// 1 July is summer time in New York: four hours behind UTC.
	expect(new Date(2026, 6, 1, 12).getTimezoneOffset()).toBe(240);
});
afterEach(() => {
	if (ambientTz === undefined) delete process.env.TZ;
	else process.env.TZ = ambientTz;
});

/** A local wall-clock time; `month` is 1-based. */
function at(
	year: number,
	month: number,
	day: number,
	hour = 12,
	minute = 0,
): Date {
	return new Date(year, month - 1, day, hour, minute);
}

/** The last millisecond of a local calendar day. */
function endOfDay(year: number, month: number, day: number): Date {
	return new Date(year, month - 1, day, 23, 59, 59, 999);
}

/** The local calendar day the real clock is on right now, formatted YYYY-MM-DD. */
function today(): string {
	// Local getters, zero-padded: no Intl or locale data involved, so it holds on any Node build.
	const now = new Date();
	const pad = (n: number) => String(n).padStart(2, "0");
	return `${now.getFullYear()}-${pad(now.getMonth() + 1)}-${pad(now.getDate())}`;
}

// "Now" for most tests: mid-afternoon on 2026-09-19. A function, so each call reads the wall
// clock in the zone the test is running in (a module-level Date would be built before it is set).
const now = () => at(2026, 9, 19, 15, 30);

/**
 * A day's per-model series, in a fixed order. The record's keys are an implementation detail
 * that no consumer should parse, so tests read the series and let each name its own provider
 * and model.
 */
function seriesOf(day: DayBucket | undefined): ModelTotals[] {
	return Object.values(day?.byModel ?? {}).sort(
		(a, b) =>
			a.provider.localeCompare(b.provider) || a.model.localeCompare(b.model),
	);
}

// Reviewed (round 1, F3): aggregate.ts is strictly downstream of the opencode reader, which
// already clamps every token bucket to a finite positive number or 0, rejects any row with an
// empty provider/model/messageId/sessionId or an unusable `completed` timestamp, and drops rows
// whose five buckets are all zero (src/sources/opencode.ts, `toRow`/`bucket`). No PricedRow this
// fixture builds, or that a real read can produce, can carry a non-finite or negative token, an
// empty provider or model string, or an all-zero bucket set. This factory's four unspecified
// token buckets default to 0, which is why a `Number.isFinite(x) && x > 0` clamp on the buckets,
// or an `if (rows.length === 0) return days;` early-out, both slip past the coverage gate here
// (the zero default drives both sides of `x > 0`, and the "defaults to 30 days" test supplies
// the empty array) without the guard doing anything real. The green stage reads row.tokens.*,
// row.provider, row.model, row.timestamp and row.notionalCost directly: no Number.isFinite,
// >= 0, empty-string, rows.length === 0 or windowDays <= 0 guard belongs in aggregate.ts. That
// is an instruction for the green implementation, not something to add another test for.
function pricedRow(
	overrides: Partial<Omit<PricedRow, "tokens">> & {
		tokens?: Partial<PricedRow["tokens"]>;
	} = {},
): PricedRow {
	const { tokens, ...rest } = overrides;
	const provider = rest.provider ?? "anthropic";
	const model = rest.model ?? "claude-sonnet-4-5";
	return {
		source: "opencode",
		provider,
		model,
		timestamp: at(2026, 9, 19, 9, 0),
		sessionId: "ses_test",
		messageId: "msg_test",
		notionalCost: 0,
		unpriced: false,
		rateCard: {
			provider,
			model,
			rates: null,
			tableKey: null,
			listPrice: false,
			overridden: false,
		},
		...rest,
		tokens: {
			input: 0,
			output: 0,
			reasoning: 0,
			cacheRead: 0,
			cacheWrite: 0,
			...tokens,
		},
	};
}

describe("aggregateDaily: by source", () => {
	it("splits each day's cost, tokens and responses by the source that produced them", () => {
		const [day] = aggregateDaily(
			[
				pricedRow({
					source: "claude",
					tokens: { input: 100 },
					notionalCost: 1,
				}),
				pricedRow({
					source: "claude",
					tokens: { output: 50, cacheRead: 25 },
					notionalCost: 0.5,
				}),
				pricedRow({
					source: "codex",
					tokens: { input: 10 },
					notionalCost: 0.25,
				}),
			],
			1,
			now(),
		);
		expect(day?.bySource).toEqual({
			claude: { notionalCost: 1.5, tokens: 175, responses: 2 },
			codex: { notionalCost: 0.25, tokens: 10, responses: 1 },
		});
		// The sources add up to the day.
		expect(day?.notionalCost).toBeCloseTo(1.75, 9);
		expect(day?.tokens).toBe(185);
		expect(day?.responses).toBe(3);
	});

	it("a quiet day has no source, and a source sits only on the days it ran", () => {
		const days = aggregateDaily(
			[
				pricedRow({
					source: "codex",
					timestamp: at(2026, 9, 18),
					tokens: { input: 1 },
				}),
			],
			3,
			now(),
		);
		expect(days.map((d) => Object.keys(d.bySource))).toEqual([
			[],
			["codex"],
			[],
		]);
	});

	it.each([["__proto__"], ["constructor"], ["toString"]])(
		"a source named %j is kept as a key of its own",
		(name) => {
			const [day] = aggregateDaily(
				[pricedRow({ source: name, tokens: { input: 7 }, notionalCost: 2 })],
				1,
				now(),
			);
			const totals = { notionalCost: 2, tokens: 7, responses: 1 };
			expect(Object.keys(day?.bySource ?? {})).toEqual([name]);
			expect(Object.entries(day?.bySource ?? {})).toEqual([[name, totals]]);
			expect(JSON.parse(JSON.stringify(day?.bySource))).toEqual(
				JSON.parse(`{${JSON.stringify(name)}:${JSON.stringify(totals)}}`),
			);
		},
	);
});

describe("aggregateDaily: window", () => {
	it("returns one bucket per calendar day ending today, oldest first, with quiet days zero-filled", () => {
		const days = aggregateDaily(
			[
				pricedRow({
					timestamp: at(2026, 9, 15),
					tokens: { input: 100 },
					notionalCost: 0.5,
				}),
				pricedRow({
					timestamp: at(2026, 9, 19),
					tokens: { output: 40 },
					notionalCost: 0.25,
				}),
			],
			5,
			now(),
		);

		expect(
			days.map((d) => [d.day, d.responses, d.tokens, d.notionalCost]),
		).toEqual([
			["2026-09-15", 1, 100, 0.5],
			["2026-09-16", 0, 0, 0],
			["2026-09-17", 0, 0, 0],
			["2026-09-18", 0, 0, 0],
			["2026-09-19", 1, 40, 0.25],
		]);
		expect(days[2]).toEqual({
			day: "2026-09-17",
			byModel: {},
			bySource: {},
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

		// F10/F11: cost and per-model series must land on the day the row completed on, not pile
		// onto one end of the window. Two distinct non-quiet days pin that a mutant routing every
		// row's cost or series through the first or last bucket cannot pass unnoticed.
		expect(seriesOf(days[0])).toEqual([
			{
				provider: "anthropic",
				model: "claude-sonnet-4-5",
				notionalCost: 0.5,
				tokens: 100,
				unpricedTokens: 0,
				responses: 1,
			},
		]);
		expect(seriesOf(days[4])).toEqual([
			{
				provider: "anthropic",
				model: "claude-sonnet-4-5",
				notionalCost: 0.25,
				tokens: 40,
				unpricedTokens: 0,
				responses: 1,
			},
		]);
	});

	it("sums each token bucket per day, across models, on the day the response completed", () => {
		const days = aggregateDaily(
			[
				pricedRow({
					timestamp: at(2026, 9, 18),
					tokens: {
						input: 100,
						output: 40,
						reasoning: 3,
						cacheRead: 900,
						cacheWrite: 7,
					},
				}),
				pricedRow({
					timestamp: at(2026, 9, 18, 15),
					model: "other-model",
					tokens: { input: 1, output: 2, cacheRead: 4 },
				}),
				pricedRow({
					timestamp: at(2026, 9, 19),
					tokens: { output: 10, cacheWrite: 20 },
				}),
			],
			3,
			now(),
		);

		expect(days.map((d) => d.tokenBuckets)).toEqual([
			{ input: 0, output: 0, reasoning: 0, cacheRead: 0, cacheWrite: 0 },
			{
				input: 101,
				output: 42,
				reasoning: 3,
				cacheRead: 904,
				cacheWrite: 7,
			},
			{ input: 0, output: 10, reasoning: 0, cacheRead: 0, cacheWrite: 20 },
		]);
		// The buckets are the same tokens the day's total counts, split out.
		expect(days[1]?.tokens).toBe(101 + 42 + 3 + 904 + 7);
	});

	it("defaults to the 30 days ending today", () => {
		// The real clock, never faked: bracket the call so a midnight rollover cannot flake it.
		const before = today();
		const days = aggregateDaily([]);
		const after = today();

		expect(days).toHaveLength(30);
		expect([before, after]).toContain(days.at(-1)?.day);
	});

	it("assigns each response to the local calendar day it completed on, and counts whole calendar days: nothing before the first day, nothing after today", () => {
		const days = aggregateDaily(
			[
				// Last millisecond before the window (a rolling 3 x 24h window would keep it).
				pricedRow({ timestamp: endOfDay(2026, 9, 16), tokens: { input: 1 } }),
				// First moment of the window.
				pricedRow({ timestamp: at(2026, 9, 17, 0, 0), tokens: { input: 10 } }),
				// Last moment of today, later than now() but still today.
				pricedRow({ timestamp: endOfDay(2026, 9, 19), tokens: { input: 100 } }),
				// Tomorrow.
				pricedRow({
					timestamp: at(2026, 9, 20, 0, 0),
					tokens: { input: 1000 },
				}),
			],
			3,
			now(),
		);

		expect(days.map((d) => [d.day, d.tokens])).toEqual([
			["2026-09-17", 10],
			["2026-09-18", 0],
			["2026-09-19", 100],
		]);
	});
});

describe("aggregateDaily: totals", () => {
	// `responses` counts rows, not tokens: every matching row is one response, even a row whose
	// priced tokens are all zero. Reviewed: implement this as a plain `+= 1` per row with no
	// `tokens > 0` guard; that guard would still pass every case below, so it is an implementation
	// instruction for this bead rather than something to add another test for.
	it("sums cost, tokens (all five buckets) and responses per day, split by provider and model", () => {
		const [day] = aggregateDaily(
			[
				pricedRow({
					provider: "anthropic",
					model: "claude-sonnet-4-5",
					tokens: {
						input: 1000,
						output: 200,
						reasoning: 30,
						cacheRead: 4000,
						cacheWrite: 500,
					},
					notionalCost: 0.25,
				}),
				pricedRow({
					provider: "anthropic",
					model: "claude-sonnet-4-5",
					tokens: { input: 10, output: 20 },
					notionalCost: 0.5,
				}),
				// Same model id through another provider stays a separate series.
				pricedRow({
					provider: "github-copilot",
					model: "claude-sonnet-4-5",
					tokens: { input: 100, output: 50 },
					notionalCost: 1.5,
				}),
				// A gateway's model id can itself contain a slash. The series still names its provider
				// and model as they arrived; a joined "provider/model" string cannot be split back.
				pricedRow({
					provider: "openrouter",
					model: "anthropic/claude-sonnet-4.5",
					tokens: { input: 200, output: 40 },
					notionalCost: 0.5,
				}),
			],
			1,
			now(),
		);

		expect(day?.day).toBe("2026-09-19");
		expect(day?.notionalCost).toBe(2.75);
		expect(day?.tokens).toBe(6150);
		expect(day?.responses).toBe(4);
		expect(seriesOf(day)).toEqual([
			{
				provider: "anthropic",
				model: "claude-sonnet-4-5",
				notionalCost: 0.75,
				tokens: 5760,
				unpricedTokens: 0,
				responses: 2,
			},
			{
				provider: "github-copilot",
				model: "claude-sonnet-4-5",
				notionalCost: 1.5,
				tokens: 150,
				unpricedTokens: 0,
				responses: 1,
			},
			{
				provider: "openrouter",
				model: "anthropic/claude-sonnet-4.5",
				notionalCost: 0.5,
				tokens: 240,
				unpricedTokens: 0,
				responses: 1,
			},
		]);
	});

	it("marks a model's series as overridden when any of its responses was priced from a local override", () => {
		const [day] = aggregateDaily(
			[
				pricedRow({
					tokens: { input: 100 },
					notionalCost: 1,
					overridden: true,
				}),
				pricedRow({ tokens: { input: 100 }, notionalCost: 1 }),
				pricedRow({
					provider: "openai",
					model: "gpt-5",
					tokens: { input: 10 },
					notionalCost: 1,
				}),
			],
			1,
			now(),
		);
		const [sonnet, gpt] = seriesOf(day).sort((a, b) =>
			a.model.localeCompare(b.model),
		);
		expect(sonnet?.model).toBe("claude-sonnet-4-5");
		expect(sonnet?.overridden).toBe(true);
		expect(gpt?.model).toBe("gpt-5");
		expect(gpt).not.toHaveProperty("overridden");
	});

	it("marks a model's series as list-priced when any of its responses carries the first-party price label, and not otherwise", () => {
		const [day] = aggregateDaily(
			[
				pricedRow({
					tokens: { input: 100 },
					notionalCost: 1,
					priceLabel: FIRST_PARTY_FALLBACK_LABEL,
				}),
				// The same model's unmarked companion: a response with tokens no rate covered,
				// left unpriced, after the labelled one. It must not wash out the mark.
				pricedRow({
					tokens: { input: 100 },
					notionalCost: 0,
					unpriced: true,
				}),
				pricedRow({
					provider: "openai",
					model: "gpt-5",
					tokens: { input: 10 },
					notionalCost: 1,
				}),
				pricedRow({
					provider: "mine",
					model: "gpt-5",
					tokens: { input: 10 },
					notionalCost: 1,
					overridden: true,
				}),
			],
			1,
			now(),
		);
		const byProvider = Object.fromEntries(
			seriesOf(day).map((s) => [s.provider, s]),
		);
		expect(byProvider.anthropic?.listPriced).toBe(true);
		// ...and the model carries both "no rate" and "list price".
		expect(byProvider.anthropic?.unpricedTokens).toBe(100);
		expect(byProvider.openai).not.toHaveProperty("listPriced");
		// An override carries its own mark and not this one.
		expect(byProvider.mine?.overridden).toBe(true);
		expect(byProvider.mine).not.toHaveProperty("listPriced");
	});

	it("marks the list price per day: a day without a list-priced response of the model carries no mark", () => {
		const days = aggregateDaily(
			[
				pricedRow({
					timestamp: at(2026, 9, 18),
					priceLabel: FIRST_PARTY_FALLBACK_LABEL,
				}),
				pricedRow({ timestamp: at(2026, 9, 19) }),
			],
			2,
			now(),
		);
		expect(seriesOf(days[0] as DayBucket)[0]?.listPriced).toBe(true);
		expect(seriesOf(days[1] as DayBucket)[0]).not.toHaveProperty("listPriced");
	});

	it("keeps unpriced responses' tokens at cost 0 and reports them per model", () => {
		const [day] = aggregateDaily(
			[
				pricedRow({
					provider: "anthropic",
					model: "claude-sonnet-4-5",
					tokens: { input: 100 },
					notionalCost: 1,
				}),
				// Same model, but this response had a bucket with no published rate.
				pricedRow({
					provider: "anthropic",
					model: "claude-sonnet-4-5",
					tokens: { cacheWrite: 50 },
					notionalCost: 0,
					unpriced: true,
				}),
				pricedRow({
					provider: "example-gateway",
					model: "example-model",
					tokens: { input: 700, output: 300 },
					notionalCost: 0,
					unpriced: true,
				}),
			],
			1,
			now(),
		);

		expect(seriesOf(day)).toEqual([
			{
				provider: "anthropic",
				model: "claude-sonnet-4-5",
				notionalCost: 1,
				tokens: 150,
				unpricedTokens: 50,
				responses: 2,
			},
			{
				provider: "example-gateway",
				model: "example-model",
				notionalCost: 0,
				tokens: 1000,
				unpricedTokens: 1000,
				responses: 1,
			},
		]);
		expect(day?.tokens).toBe(1150);
		expect(day?.notionalCost).toBe(1);
	});

	// Two responses to the same unpriced model on the same day (an ordinary shape: several calls to
	// one unpriced model in a session). unpricedTokens must be the SUM of both rows' tokens; a series
	// that assigns instead of accumulating (`series.unpricedTokens = tokens`) would report only the
	// second row's 200, not both rows' 500, and every other unpriced fixture in this file has at most
	// one unpriced row per (provider, model) per day, so only this case can catch that mutant.
	it("sums unpricedTokens across multiple unpriced rows for the same model on the same day", () => {
		const [day] = aggregateDaily(
			[
				pricedRow({
					provider: "example-gateway",
					model: "example-model",
					tokens: { input: 300 },
					notionalCost: 0,
					unpriced: true,
				}),
				pricedRow({
					provider: "example-gateway",
					model: "example-model",
					tokens: { output: 200 },
					notionalCost: 0,
					unpriced: true,
				}),
			],
			1,
			now(),
		);

		expect(seriesOf(day)).toEqual([
			{
				provider: "example-gateway",
				model: "example-model",
				notionalCost: 0,
				tokens: 500,
				unpricedTokens: 500,
				responses: 2,
			},
		]);
	});

	it("adds costs without rounding them", () => {
		const [day] = aggregateDaily(
			[
				pricedRow({ notionalCost: 0.0012345 }),
				pricedRow({ notionalCost: 0.0045678 }),
			],
			1,
			now(),
		);

		// Sub-cent amounts, so a bucket that rounds its cost (to cents, mills or any display
		// precision), per model or per day, cannot match. Rounding is the renderer's job.
		expect(day?.notionalCost).toBeCloseTo(0.0058023, 10);
		expect(seriesOf(day)[0]?.notionalCost).toBeCloseTo(0.0058023, 10);
	});
});

describe("aggregateDaily: daylight-saving changes", () => {
	// On the day a zone's clocks change, that day is 23 or 25 hours long, and a window that counts
	// 24-hour steps skips the short day or repeats the long one. One zone with both changes covers
	// both failures; the file pins the zone (see the top).
	//
	// `days` is [change day - 2, - 1, change day, + 1]; `hours` is the length of the change day.
	const changes = [
		{
			name: "US spring forward",
			hours: 23,
			year: 2026,
			month: 3,
			day: 8,
			days: ["2026-03-06", "2026-03-07", "2026-03-08", "2026-03-09"],
		},
		{
			name: "US fall back",
			hours: 25,
			year: 2026,
			month: 11,
			day: 1,
			days: ["2026-10-30", "2026-10-31", "2026-11-01", "2026-11-02"],
		},
	];

	it.each(changes)(
		"neither skips nor repeats a day across the $name",
		({ hours, year, month, day, days }) => {
			// The zone must really change its clocks on this day, or the case would pass vacuously.
			const dayLength =
				new Date(year, month - 1, day + 1).getTime() -
				new Date(year, month - 1, day).getTime();
			expect(dayLength / 3_600_000).toBe(hours);

			const rows = [
				pricedRow({
					timestamp: at(year, month, day, 0, 30),
					tokens: { input: 1 },
				}),
				pricedRow({
					timestamp: at(year, month, day, 23, 30),
					tokens: { input: 10 },
				}),
			];
			const [d0, d1, d2, d3] = days;
			const tokensPerDay = (out: ReturnType<typeof aggregateDaily>) =>
				out.map((d) => [d.day, d.tokens]);

			// Shortly after midnight the day after the change: 24 hours earlier is NOT the change day
			// when that day had only 23 hours.
			const justAfter = aggregateDaily(
				rows,
				4,
				at(year, month, day + 1, 0, 30),
			);
			expect(tokensPerDay(justAfter)).toEqual([
				[d0, 0],
				[d1, 0],
				[d2, 11],
				[d3, 0],
			]);

			// Late on the change day: 24 hours earlier is still the change day when it had 25 hours.
			const lateOnDay = aggregateDaily(rows, 3, at(year, month, day, 23, 30));
			expect(tokensPerDay(lateOnDay)).toEqual([
				[d0, 0],
				[d1, 0],
				[d2, 11],
			]);
		},
	);
});

describe("unpricedModels", () => {
	it("lists each model with unpriced usage once, tokens summed across days, largest first", () => {
		const days = aggregateDaily(
			[
				pricedRow({
					timestamp: at(2026, 9, 18),
					provider: "example-gateway",
					model: "example-model",
					tokens: { input: 300 },
					unpriced: true,
				}),
				pricedRow({
					timestamp: at(2026, 9, 19),
					provider: "example-gateway",
					model: "example-model",
					tokens: { input: 200 },
					unpriced: true,
				}),
				// A gateway's model id can itself contain a slash; the pair still comes back whole.
				pricedRow({
					timestamp: at(2026, 9, 19),
					provider: "openrouter",
					model: "anthropic/claude-sonnet-4.5",
					tokens: { output: 700 },
					unpriced: true,
				}),
				// Reviewed (F9): same day, same series as the row above, but this response's tokens
				// were fully priced. The series is now mixed (700 unpriced + 40 priced = 740 total
				// tokens), so on the totals map's *fresh*-entry arm, summing `series.tokens` instead of
				// `series.unpricedTokens` would report 740, not 700. Every other series in this fixture
				// that creates a fresh entry is wholly unpriced (tokens === unpricedTokens there), so
				// without this row that substitution passes unnoticed.
				pricedRow({
					timestamp: at(2026, 9, 19),
					provider: "openrouter",
					model: "anthropic/claude-sonnet-4.5",
					tokens: { input: 40 },
					notionalCost: 0.3,
				}),
				pricedRow({
					timestamp: at(2026, 9, 19),
					provider: "anthropic",
					model: "claude-sonnet-4-5",
					tokens: { input: 900 },
					notionalCost: 2,
				}),
				// Reviewed (F6): same series as the row above, but this response's cache-write bucket
				// had no published rate. The series is now mixed (900 priced tokens, 50 unpriced), so
				// summing `series.tokens` here instead of `series.unpricedTokens` would report 950, not
				// 50, and still pass every other case in this file (every other unpriced fixture row is
				// wholly unpriced, so tokens == unpricedTokens there).
				pricedRow({
					timestamp: at(2026, 9, 19),
					provider: "anthropic",
					model: "claude-sonnet-4-5",
					tokens: { cacheWrite: 50 },
					unpriced: true,
				}),
				// Reviewed (F7): same series as above, but this row lands on the earlier day and is
				// itself unpriced. It makes the anthropic series span both days with nonzero unpriced
				// tokens on each, so the second day hits the totals map's *accumulate* arm rather than
				// creating a fresh entry (unlike a wholly priced earlier row, which the F8 skip drops
				// before an entry ever exists, leaving the second day to hit the fresh arm instead and
				// masking this exact mutant). Summing `series.tokens` instead of `series.unpricedTokens`
				// on that accumulate step would report 975 (25 + 950), not 75 (25 + 50).
				pricedRow({
					timestamp: at(2026, 9, 18),
					provider: "anthropic",
					model: "claude-sonnet-4-5",
					tokens: { cacheRead: 25 },
					unpriced: true,
				}),
			],
			2,
			now(),
		);

		expect(unpricedModels(days)).toEqual([
			{
				provider: "openrouter",
				model: "anthropic/claude-sonnet-4.5",
				tokens: 700,
			},
			{ provider: "example-gateway", model: "example-model", tokens: 500 },
			{ provider: "anthropic", model: "claude-sonnet-4-5", tokens: 75 },
		]);
	});

	// Reviewed (F8): a model can appear in `days` with no unpriced usage at all (every row priced).
	// unpricedModels reports models with unpriced usage, not every model that was ever seen, so a
	// wholly priced series must not show up as a false alarm at `tokens: 0`.
	it("omits models whose usage was entirely priced", () => {
		const days = aggregateDaily(
			[
				pricedRow({
					provider: "anthropic",
					model: "claude-sonnet-4-5",
					tokens: { input: 100 },
					notionalCost: 1,
				}),
			],
			1,
			now(),
		);

		expect(unpricedModels(days)).toEqual([]);
	});

	// Equal tokens tie-break on model id, then provider (the same model id can come through two
	// providers). Reviewed (round 1, F4): a stable sort with no tie-break at all returns arrival
	// order, so only a reversed arrival can expose that; feeding the already-sorted order too
	// added no kill a reversed arrival didn't already cover (mutation testing), so one case
	// carries the check.
	const sorted = [
		{ provider: "example-gateway", model: "alpha-model" },
		{ provider: "provider-a", model: "shared-model" },
		{ provider: "provider-b", model: "shared-model" },
		{ provider: "example-gateway", model: "zeta-model" },
	];
	it("orders models with equal unpriced tokens by model id, then provider", () => {
		const days = aggregateDaily(
			[...sorted].reverse().map(({ provider, model }) =>
				pricedRow({
					provider,
					model,
					tokens: { input: 100 },
					unpriced: true,
				}),
			),
			1,
			now(),
		);

		expect(unpricedModels(days)).toEqual(
			sorted.map((pair) => ({ ...pair, tokens: 100 })),
		);
	});
});

describe("aggregateTokenMix", () => {
	const mix = (
		rows: PricedRow[],
		windowDays = 3,
	): ReturnType<typeof aggregateTokenMix> =>
		aggregateTokenMix(rows, windowDays, now());

	it("is all zeros for a window with no responses", () => {
		expect(mix([])).toEqual({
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
		});
	});

	it("sums each token bucket and counts responses across the window's days", () => {
		expect(
			mix([
				pricedRow({
					timestamp: at(2026, 9, 17),
					tokens: { input: 1, output: 2, reasoning: 4, cacheRead: 8 },
				}),
				pricedRow({
					timestamp: at(2026, 9, 19),
					tokens: { input: 16, output: 32, reasoning: 64, cacheWrite: 128 },
				}),
			]),
		).toEqual({
			responses: 2,
			input: 17,
			output: 34,
			reasoning: 68,
			reasoningReportedOutput: 34,
			reasoningReportedResponses: 2,
			cacheRead: 8,
			cacheWrite: 128,
			toolReportingResponses: 0,
			toolUsingResponses: 0,
			toolCalls: [],
		});
	});

	it("counts output toward the reasoning basis only for sources that report a reasoning split", () => {
		const total = mix([
			pricedRow({
				timestamp: at(2026, 9, 17),
				tokens: { output: 10, reasoning: 5 },
			}),
			pricedRow({
				source: "claude",
				reasoningUnreported: true,
				timestamp: at(2026, 9, 18),
				tokens: { output: 1000 },
			}),
		]);
		expect(total.output).toBe(1010);
		expect(total.reasoning).toBe(5);
		expect(total.reasoningReportedOutput).toBe(10);
		expect(total.reasoningReportedResponses).toBe(1);
		expect(total.responses).toBe(2);
	});

	it("counts a reporting source's input-only responses as reporting, though they carry no output", () => {
		const total = mix([
			pricedRow({ timestamp: at(2026, 9, 17), tokens: { input: 10 } }),
			pricedRow({ timestamp: at(2026, 9, 18), tokens: { input: 20 } }),
		]);
		expect(total.reasoningReportedResponses).toBe(2);
		expect(total.reasoningReportedOutput).toBe(0);
		expect(total.reasoning).toBe(0);
	});

	it("leaves out responses before the window's first local day and after today", () => {
		expect(
			mix([
				pricedRow({ timestamp: endOfDay(2026, 9, 16), tokens: { input: 1 } }),
				pricedRow({ timestamp: at(2026, 9, 17, 0, 0), tokens: { input: 10 } }),
				pricedRow({ timestamp: at(2026, 9, 20, 0, 0), tokens: { input: 100 } }),
			]),
		).toMatchObject({ responses: 1, input: 10 });
	});

	it("agrees with aggregateDaily on how many responses and tokens the window holds", () => {
		const rows = [
			pricedRow({
				timestamp: at(2026, 9, 18),
				tokens: { input: 5, output: 6 },
			}),
			pricedRow({ timestamp: at(2026, 9, 19), tokens: { cacheRead: 7 } }),
		];
		const days = aggregateDaily(rows, 3, now());
		const total = mix(rows);
		expect(total.responses).toBe(days.reduce((n, d) => n + d.responses, 0));
		expect(total.input + total.output + total.reasoning + total.cacheRead).toBe(
			days.reduce((n, d) => n + d.tokens, 0),
		);
	});

	describe("tool calls", () => {
		const claude = (over: Partial<PricedRow> = {}) =>
			pricedRow({
				source: "claude",
				toolsReported: true,
				timestamp: at(2026, 9, 18),
				...over,
			});

		it("counts, among the responses of sources that record tools, those that called one, and each tool's calls", () => {
			const total = mix([
				claude({ toolCalls: ["Read", "Read", "Bash"] }),
				claude({ toolCalls: ["Read"] }),
				claude(),
				// A source that records no tools: in the window, but not in the basis.
				pricedRow({ timestamp: at(2026, 9, 18) }),
			]);
			expect(total.responses).toBe(4);
			expect(total.toolReportingResponses).toBe(3);
			expect(total.toolUsingResponses).toBe(2);
			expect(total.toolCalls).toEqual([
				{ tool: "Read", calls: 3 },
				{ tool: "Bash", calls: 1 },
			]);
		});

		it("is empty when no source in the window records tools", () => {
			const total = mix([pricedRow({ timestamp: at(2026, 9, 18) })]);
			expect(total).toMatchObject({
				toolReportingResponses: 0,
				toolUsingResponses: 0,
				toolCalls: [],
			});
		});

		it("orders tools by calls, then by name, so equal tools keep a stable order", () => {
			const total = mix([
				claude({ toolCalls: ["b", "c", "a", "d", "d"] }),
				claude({ toolCalls: ["c"] }),
			]);
			expect(total.toolCalls).toEqual([
				{ tool: "c", calls: 2 },
				{ tool: "d", calls: 2 },
				{ tool: "a", calls: 1 },
				{ tool: "b", calls: 1 },
			]);
		});

		it("counts a tool named like an Object property as a tool", () => {
			expect(
				mix([claude({ toolCalls: ["__proto__", "constructor", "__proto__"] })])
					.toolCalls,
			).toEqual([
				{ tool: "__proto__", calls: 2 },
				{ tool: "constructor", calls: 1 },
			]);
		});

		it("leaves out the calls of responses outside the window", () => {
			const total = mix([
				claude({ timestamp: endOfDay(2026, 9, 16), toolCalls: ["old"] }),
				claude({ timestamp: at(2026, 9, 20, 0, 0), toolCalls: ["future"] }),
				claude({ timestamp: at(2026, 9, 17, 0, 0), toolCalls: ["first"] }),
			]);
			expect(total.toolReportingResponses).toBe(1);
			expect(total.toolUsingResponses).toBe(1);
			expect(total.toolCalls).toEqual([{ tool: "first", calls: 1 }]);
		});
	});

	it("defaults to the 30 days ending today", () => {
		const recent = new Date();
		const old = new Date(
			recent.getFullYear(),
			recent.getMonth(),
			recent.getDate() - 40,
			12,
		);
		expect(
			aggregateTokenMix([
				pricedRow({ timestamp: old, tokens: { input: 9 } }),
				pricedRow({ timestamp: recent, tokens: { input: 1 } }),
			]),
		).toMatchObject({ responses: 1, input: 1 });
	});
});

describe("aggregateToolDays", () => {
	const toolDays = (rows: PricedRow[], windowDays = 3) =>
		aggregateToolDays(rows, windowDays, now());
	/** A response from a source that records tool calls. */
	const claude = (over: Partial<PricedRow> = {}) =>
		pricedRow({
			source: "claude",
			toolsReported: true,
			timestamp: at(2026, 9, 18),
			...over,
		});

	it("has one entry per day of the window, oldest first, the same days as the daily buckets, zero for a window with no responses", () => {
		expect(toolDays([])).toEqual([
			{ day: "2026-09-17", toolReportingResponses: 0, toolUsingResponses: 0 },
			{ day: "2026-09-18", toolReportingResponses: 0, toolUsingResponses: 0 },
			{ day: "2026-09-19", toolReportingResponses: 0, toolUsingResponses: 0 },
		]);
		expect(toolDays([]).map((d) => d.day)).toEqual(
			aggregateDaily([], 3, now()).map((d) => d.day),
		);
	});

	it("counts, per day, the responses of sources that record tools and those of them that called one", () => {
		expect(
			toolDays([
				claude({ timestamp: at(2026, 9, 17), toolCalls: ["Read"] }),
				claude({ timestamp: at(2026, 9, 17), toolCalls: ["Read", "Bash"] }),
				claude({ timestamp: at(2026, 9, 17) }),
				claude({ timestamp: at(2026, 9, 19), toolCalls: ["Edit"] }),
			]),
		).toEqual([
			{ day: "2026-09-17", toolReportingResponses: 3, toolUsingResponses: 2 },
			{ day: "2026-09-18", toolReportingResponses: 0, toolUsingResponses: 0 },
			{ day: "2026-09-19", toolReportingResponses: 1, toolUsingResponses: 1 },
		]);
	});

	it("counts a response by the many tools it called once, and a response that reports tools but called none as reporting only", () => {
		const [first] = toolDays([
			claude({ timestamp: at(2026, 9, 17), toolCalls: ["a", "a", "b", "c"] }),
			claude({ timestamp: at(2026, 9, 17), toolCalls: [] }),
		]);
		expect(first).toEqual({
			day: "2026-09-17",
			toolReportingResponses: 2,
			toolUsingResponses: 1,
		});
	});

	it("leaves a source that records no tool calls out of both counts, so its day is not a day of no tool use", () => {
		const got = toolDays([
			pricedRow({ timestamp: at(2026, 9, 17) }),
			pricedRow({ timestamp: at(2026, 9, 17), toolCalls: ["Read"] }),
			claude({ timestamp: at(2026, 9, 18), toolCalls: ["Read"] }),
		]);
		expect(
			got.map((d) => [d.toolReportingResponses, d.toolUsingResponses]),
		).toEqual([
			[0, 0],
			[1, 1],
			[0, 0],
		]);
	});

	it("leaves out responses outside the window and rows whose time is not a time", () => {
		const got = toolDays([
			claude({ timestamp: endOfDay(2026, 9, 16), toolCalls: ["old"] }),
			claude({ timestamp: at(2026, 9, 20, 0, 0), toolCalls: ["future"] }),
			claude({ timestamp: new Date(Number.NaN), toolCalls: ["never"] }),
			claude({ timestamp: at(2026, 9, 17, 0, 0), toolCalls: ["first"] }),
		]);
		expect(
			got.map((d) => [d.toolReportingResponses, d.toolUsingResponses]),
		).toEqual([
			[1, 1],
			[0, 0],
			[0, 0],
		]);
	});

	it("adds up over the window to the token mix's tool-reporting and tool-using responses", () => {
		const rows = [
			claude({ timestamp: at(2026, 9, 17), toolCalls: ["Read"] }),
			claude({ timestamp: at(2026, 9, 17) }),
			claude({ timestamp: at(2026, 9, 18), toolCalls: ["Bash", "Read"] }),
			pricedRow({ timestamp: at(2026, 9, 18), toolCalls: ["Read"] }),
			claude({ timestamp: at(2026, 9, 19) }),
			claude({ timestamp: at(2026, 9, 10), toolCalls: ["old"] }),
		];
		const days = toolDays(rows);
		const total = aggregateTokenMix(rows, 3, now());
		expect(total.toolReportingResponses).toBe(4);
		expect(days.reduce((n, d) => n + d.toolReportingResponses, 0)).toBe(
			total.toolReportingResponses,
		);
		expect(days.reduce((n, d) => n + d.toolUsingResponses, 0)).toBe(
			total.toolUsingResponses,
		);
	});

	it("buckets by local calendar day, not UTC day", () => {
		// 23:30 local on the 18th is already the 19th in UTC; 00:30 local on the 19th is the same day.
		const got = toolDays([
			claude({ timestamp: at(2026, 9, 18, 23, 30), toolCalls: ["Read"] }),
			claude({ timestamp: at(2026, 9, 19, 0, 30) }),
		]);
		expect(got.map((d) => [d.day, d.toolReportingResponses])).toEqual([
			["2026-09-17", 0],
			["2026-09-18", 1],
			["2026-09-19", 1],
		]);
	});

	it("defaults to the 30 days ending today", () => {
		const recent = new Date();
		const old = new Date(
			recent.getFullYear(),
			recent.getMonth(),
			recent.getDate() - 40,
			12,
		);
		const got = aggregateToolDays([
			claude({ timestamp: old, toolCalls: ["Read"] }),
			claude({ timestamp: recent, toolCalls: ["Read"] }),
		]);
		expect(got).toHaveLength(30);
		expect(got.reduce((n, d) => n + d.toolReportingResponses, 0)).toBe(1);
	});
});

describe("aggregateSkills", () => {
	const skills = (rows: PricedRow[], windowDays = 3) =>
		aggregateSkills(rows, windowDays, now());
	const claude = (over: Partial<PricedRow> = {}) =>
		pricedRow({ source: "claude", skillsReported: true, ...over });

	it("has nothing to report for a window with no responses", () => {
		expect(skills([])).toEqual({ reportingResponses: 0, bySkill: [] });
	});

	it("counts only the responses of sources that record skills as the basis for coverage", () => {
		expect(
			skills([pricedRow(), pricedRow(), claude(), claude({ skill: "pdf" })]),
		).toEqual({
			reportingResponses: 2,
			bySkill: [
				{ skill: "pdf", invocations: 0, responses: 1, notionalCost: 0 },
			],
		});
	});

	it("sums each skill's invocations, following responses and cost", () => {
		expect(
			skills([
				claude({ skillInvocations: ["pdf"] }),
				claude({ skill: "pdf", notionalCost: 0.5 }),
				claude({ skill: "pdf", notionalCost: 0.25 }),
				claude({
					skillInvocations: ["pdf", "docx"],
					skill: "pdf",
					notionalCost: 1,
				}),
				claude({ skill: "docx", notionalCost: 0.125 }),
				claude({ notionalCost: 9 }),
			]),
		).toEqual({
			reportingResponses: 6,
			bySkill: [
				{ skill: "pdf", invocations: 2, responses: 3, notionalCost: 1.75 },
				{ skill: "docx", invocations: 1, responses: 1, notionalCost: 0.125 },
			],
		});
	});

	it("lists a skill that was invoked but had no response after it, at no cost", () => {
		expect(skills([claude({ skillInvocations: ["lonely"] })])).toEqual({
			reportingResponses: 1,
			bySkill: [
				{ skill: "lonely", invocations: 1, responses: 0, notionalCost: 0 },
			],
		});
	});

	it("orders by cost, then invocations, then name", () => {
		const row = (skill: string, invocations: number, notionalCost: number) =>
			claude({
				skill,
				notionalCost,
				skillInvocations: Array.from({ length: invocations }, () => skill),
			});
		const order = skills([
			row("a-few", 1, 1),
			row("b-many", 2, 1),
			row("d-name", 1, 1),
			row("c-name", 1, 1),
			row("z-cheap", 5, 0.5),
		]).bySkill.map((entry) => entry.skill);
		expect(order).toEqual(["b-many", "a-few", "c-name", "d-name", "z-cheap"]);
	});

	it("covers the same window as the daily buckets: rows outside its days are left out", () => {
		expect(
			skills(
				[
					claude({ timestamp: at(2026, 9, 16, 23), skill: "old" }),
					claude({ timestamp: at(2026, 9, 17, 0), skill: "first-day" }),
					claude({ timestamp: at(2026, 9, 19, 23), skill: "last-day" }),
					claude({ timestamp: at(2026, 9, 20, 0), skill: "future" }),
				],
				3,
			).bySkill.map((entry) => entry.skill),
		).toEqual(["first-day", "last-day"]);
	});
});

describe("aggregateLatency", () => {
	const latency = (rows: PricedRow[], windowDays = 3) =>
		aggregateLatency(rows, windowDays, now());
	const timed = (durationMs: number, over: Partial<PricedRow> = {}) =>
		pricedRow({ durationMs, ...over });

	it("has nothing to report for a window with no responses", () => {
		expect(latency([])).toEqual({
			sources: [],
			byModel: [],
			overall: null,
			buckets: [0, 0, 0, 0, 0, 0, 0],
			byCacheBehavior: cacheLatency(),
		});
	});

	it("takes p50, p95 and p99 of a model's durations by linear interpolation between ranks", () => {
		// Sorted 1s 2s 3s 4s: ranks 0.5 * 3, 0.95 * 3 and 0.99 * 3 are 1.5, 2.85 and 2.97.
		const { byModel } = latency(
			[3_000, 1_000, 4_000, 2_000].map((ms) => timed(ms)),
		);
		expect(byModel).toHaveLength(1);
		const [model] = byModel;
		expect(model).toMatchObject({
			provider: "anthropic",
			model: "claude-sonnet-4-5",
			responses: 4,
		});
		expect(model?.p50).toBeCloseTo(2_500, 6);
		expect(model?.p95).toBeCloseTo(3_850, 6);
		expect(model?.p99).toBeCloseTo(3_970, 6);
	});

	it("gives one response as every percentile", () => {
		const [model] = latency([timed(1_234)]).byModel;
		expect([model?.p50, model?.p95, model?.p99]).toEqual([1_234, 1_234, 1_234]);
		expect(model?.responses).toBe(1);
	});

	it("reads an exact rank as that value, not a neighbour", () => {
		// Five durations: p50 is rank 2, exactly the third.
		const [model] = latency(
			[10, 20, 30, 40, 1_000].map((ms) => timed(ms)),
		).byModel;
		expect(model?.p50).toBe(30);
	});

	it("keeps each model apart, and the same model id under two providers apart", () => {
		const { byModel } = latency([
			timed(100, { model: "alpha" }),
			timed(300, { model: "alpha" }),
			timed(9_000, { model: "beta" }),
			timed(500, { provider: "gateway", model: "alpha" }),
		]);
		expect(
			byModel.map((m) => [m.provider, m.model, m.responses, m.p50]),
		).toEqual([
			["anthropic", "alpha", 2, 200],
			["anthropic", "beta", 1, 9_000],
			["gateway", "alpha", 1, 500],
		]);
	});

	it("pools a provider's model reported by two sources into one row", () => {
		const { byModel } = latency([
			timed(1_000, { source: "opencode" }),
			timed(3_000, { source: "claude" }),
		]);
		expect(
			byModel.map((m) => [m.provider, m.model, m.responses, m.p50]),
		).toEqual([["anthropic", "claude-sonnet-4-5", 2, 2_000]]);
	});

	it("lists the model with the most timed responses first, then by provider and model", () => {
		const order = latency([
			timed(1, { model: "z-busy" }),
			timed(1, { model: "z-busy" }),
			timed(1, { model: "b" }),
			timed(1, { model: "a" }),
		]).byModel.map((m) => m.model);
		expect(order).toEqual(["z-busy", "a", "b"]);
	});

	it("leaves a response with no duration out of the percentiles, never counting it as 0", () => {
		const { byModel } = latency([
			timed(2_000),
			pricedRow(),
			pricedRow(),
			timed(4_000),
		]);
		expect(byModel).toHaveLength(1);
		expect(byModel[0]?.responses).toBe(2);
		expect(byModel[0]?.p50).toBe(3_000);
	});

	it("leaves a model out entirely when none of its responses has a duration", () => {
		expect(
			latency([
				pricedRow({ model: "untimed" }),
				timed(5, { model: "timed" }),
			]).byModel.map((m) => m.model),
		).toEqual(["timed"]);
	});

	it("says, per source, how many of its responses in the window had a duration", () => {
		expect(
			latency([
				timed(100, { source: "opencode" }),
				timed(200, { source: "opencode" }),
				pricedRow({ source: "opencode" }),
				timed(300, { source: "claude" }),
			]).sources,
		).toEqual([
			{ source: "claude", responses: 1, timed: 1 },
			{ source: "opencode", responses: 3, timed: 2 },
		]);
	});

	it("lists a source with responses but no durations, with none timed", () => {
		const out = latency([
			pricedRow({ source: "other" }),
			pricedRow({ source: "other" }),
			timed(100, { source: "opencode" }),
		]);
		expect(out.sources).toEqual([
			{ source: "opencode", responses: 1, timed: 1 },
			{ source: "other", responses: 2, timed: 0 },
		]);
		expect(out.byModel.map((m) => m.responses)).toEqual([1]);
	});

	it("lists sources and models when no response in the window has a duration", () => {
		expect(latency([pricedRow({ source: "other" })])).toEqual({
			sources: [{ source: "other", responses: 1, timed: 0 }],
			byModel: [],
			overall: null,
			buckets: [0, 0, 0, 0, 0, 0, 0],
			byCacheBehavior: cacheLatency(),
		});
	});

	it("covers the same window as the daily buckets: rows outside its days are left out of everything", () => {
		const out = latency(
			[
				timed(1_000, { timestamp: at(2026, 9, 16, 23), source: "old" }),
				timed(2_000, { timestamp: at(2026, 9, 17, 0) }),
				timed(4_000, { timestamp: at(2026, 9, 19, 23) }),
				timed(9_000, { timestamp: at(2026, 9, 20, 0), source: "future" }),
			],
			3,
		);
		expect(out.sources).toEqual([
			{ source: "opencode", responses: 2, timed: 2 },
		]);
		expect(out.byModel.map((m) => [m.responses, m.p50])).toEqual([[2, 3_000]]);
	});

	describe("buckets (timed responses counted by how long they took)", () => {
		const EDGES = [1_999, 2_000, 4_999, 5_000, 79_999, 80_000];

		it("counts each timed response in its bucket, an edge in the higher one, and leaves untimed ones out", () => {
			const { buckets } = latency([
				...EDGES.map((ms) => timed(ms)),
				pricedRow(),
				pricedRow({ source: "other" }),
			]);
			expect(buckets).toEqual([1, 2, 1, 0, 0, 1, 1]);
			expect(buckets.reduce((a, b) => a + b, 0)).toBe(6);
		});

		it("adds up to the sources' timed responses", () => {
			const out = latency([
				timed(100, { source: "opencode" }),
				timed(3_000, { source: "claude" }),
				timed(90_000, { source: "claude", model: "other" }),
				pricedRow({ source: "opencode" }),
			]);
			expect(out.buckets.reduce((a, b) => a + b, 0)).toBe(
				out.sources.reduce((n, s) => n + s.timed, 0),
			);
			expect(out.buckets).toEqual([1, 1, 0, 0, 0, 0, 1]);
		});

		it("pools every model and source", () => {
			expect(
				latency([
					timed(1_000, { model: "a", source: "claude" }),
					timed(1_500, { model: "b", source: "opencode" }),
					timed(1_700, { provider: "gateway", model: "a" }),
				]).buckets,
			).toEqual([3, 0, 0, 0, 0, 0, 0]);
		});

		it("covers the same window as the daily buckets", () => {
			expect(
				latency(
					[
						timed(1_000, { timestamp: at(2026, 9, 16, 23) }),
						timed(3_000, { timestamp: at(2026, 9, 17, 0) }),
						timed(9_000, { timestamp: at(2026, 9, 20, 0) }),
					],
					3,
				).buckets,
			).toEqual([0, 1, 0, 0, 0, 0, 0]);
		});
	});

	describe("byCacheBehavior (timed responses classed by their own cache tokens)", () => {
		// A timed response with its own cache tokens and, whatever those are, a realistic load of
		// non-cache tokens: the class goes by the cache tokens alone.
		const cached = (
			durationMs: number,
			cacheRead: number,
			cacheWrite: number,
			over: Partial<PricedRow> = {},
		) =>
			pricedRow({
				...over,
				durationMs,
				tokens: {
					input: 5_000,
					output: 300,
					reasoning: 100,
					cacheRead,
					cacheWrite,
				},
			});
		const NONE = (ms: number, over: Partial<PricedRow> = {}) =>
			cached(ms, 0, 0, over);
		const HIT = (ms: number, over: Partial<PricedRow> = {}) =>
			cached(ms, 1_000, 0, over);
		const MIXED = (ms: number, over: Partial<PricedRow> = {}) =>
			cached(ms, 900, 100, over);
		const MISS = (ms: number, over: Partial<PricedRow> = {}) =>
			cached(ms, 0, 500, over);

		it("gives each class its own response and p50, p95 and p99, whichever order the responses come in", () => {
			// Hit: 1s 2s 3s 4s (ranks 1.5, 2.85, 2.97 of 0..3); miss: one response; the others empty.
			const out = latency([
				MISS(7_000),
				HIT(3_000),
				HIT(1_000),
				HIT(4_000),
				HIT(2_000),
			]).byCacheBehavior;
			expect(out.map((e) => [e.behavior, e.responses])).toEqual([
				["none", 0],
				["hit", 4],
				["mixed", 0],
				["miss", 1],
			]);
			const hit = out[1];
			expect(hit?.p50).toBeCloseTo(2_500, 6);
			expect(hit?.p95).toBeCloseTo(3_850, 6);
			expect(hit?.p99).toBeCloseTo(3_970, 6);
			expect(out[3]).toEqual({
				behavior: "miss",
				responses: 1,
				p50: 7_000,
				p95: 7_000,
				p99: 7_000,
			});
			expect(out[0]).toEqual(cacheLatency()[0]);
			expect(out[2]).toEqual(cacheLatency()[2]);
		});

		it("would fail if faked: one response a class, 1 s to 4 s, is 1 response and its own duration in every column of its row", () => {
			// All the same model and source, so a table by model, or one that gives every row the
			// window's pooled figures (p50 2.5 s), cannot pass.
			const out = latency([NONE(1_000), HIT(2_000), MIXED(3_000), MISS(4_000)]);
			expect(out.byModel).toHaveLength(1);
			expect(out.overall?.p50).toBeCloseTo(2_500, 6);
			expect(out.byCacheBehavior).toEqual([
				{ behavior: "none", responses: 1, p50: 1_000, p95: 1_000, p99: 1_000 },
				{ behavior: "hit", responses: 1, p50: 2_000, p95: 2_000, p99: 2_000 },
				{ behavior: "mixed", responses: 1, p50: 3_000, p95: 3_000, p99: 3_000 },
				{ behavior: "miss", responses: 1, p50: 4_000, p95: 4_000, p99: 4_000 },
			]);
		});

		it("classes each response by its own tokens, pooling every model and source in a class", () => {
			const out = latency([
				HIT(1_000, { model: "a", source: "claude" }),
				HIT(3_000, { model: "b", source: "opencode" }),
				HIT(5_000, { provider: "gateway", model: "a" }),
				MISS(9_000, { model: "a" }),
			]).byCacheBehavior;
			expect(out.map((e) => [e.behavior, e.responses, e.p50])).toEqual([
				["none", 0, 0],
				["hit", 3, 3_000],
				["mixed", 0, 0],
				["miss", 1, 9_000],
			]);
		});

		it("leaves a response with no recorded time in no class, whatever its cache tokens", () => {
			const out = latency([
				HIT(1_000),
				pricedRow({ tokens: { cacheRead: 1_000, cacheWrite: 0 } }),
				pricedRow({ tokens: { cacheRead: 0, cacheWrite: 900 } }),
				pricedRow({ source: "other" }),
			]).byCacheBehavior;
			expect(out.map((e) => e.responses)).toEqual([0, 1, 0, 0]);
		});

		it("adds up to the sources' timed responses", () => {
			const out = latency([
				NONE(100, { source: "opencode" }),
				HIT(3_000, { source: "claude" }),
				MIXED(5_000, { source: "claude", model: "other" }),
				MISS(90_000, { source: "claude" }),
				pricedRow({ source: "opencode" }),
			]);
			expect(out.byCacheBehavior.reduce((n, e) => n + e.responses, 0)).toBe(
				out.sources.reduce((n, s) => n + s.timed, 0),
			);
			expect(out.byCacheBehavior.map((e) => e.responses)).toEqual([1, 1, 1, 1]);
		});

		it("does not depend on the order of the rows", () => {
			const rows = [
				NONE(250, { model: "a" }),
				HIT(1_000),
				HIT(2_500, { source: "claude" }),
				MIXED(4_000, { model: "b" }),
				MISS(8_000),
				MISS(500, { source: "claude" }),
				HIT(1_800, { model: "b" }),
			];
			const expected = latency(rows).byCacheBehavior;
			expect(expected.map((e) => e.responses)).toEqual([1, 3, 1, 2]);
			expect(latency([...rows].reverse()).byCacheBehavior).toEqual(expected);
			expect(
				latency([...rows.slice(3), ...rows.slice(0, 3)]).byCacheBehavior,
			).toEqual(expected);
		});

		it("covers the same window as the daily buckets", () => {
			const out = latency(
				[
					HIT(1_000, { timestamp: at(2026, 9, 16, 23) }),
					HIT(3_000, { timestamp: at(2026, 9, 17, 0) }),
					MISS(9_000, { timestamp: at(2026, 9, 20, 0) }),
				],
				3,
			).byCacheBehavior;
			expect(out.map((e) => [e.responses, e.p50])).toEqual([
				[0, 0],
				[1, 3_000],
				[0, 0],
				[0, 0],
			]);
		});
	});

	describe("overall (every timed response in the window, all models pooled)", () => {
		it("is percentile() over every timed duration of every model, not an average of the models' own", () => {
			// Sorted: 1s 2s 3s 4s 5s 6s. Ranks 2.5, 4.75 and 4.95 of 0..5.
			const { overall } = latency([
				timed(5_000, { model: "a" }),
				timed(1_000, { model: "a" }),
				timed(4_000, { model: "b" }),
				timed(2_000, { model: "b" }),
				timed(6_000, { provider: "gateway", model: "a" }),
				timed(3_000, { model: "c" }),
			]);
			expect(overall?.responses).toBe(6);
			expect(overall?.p50).toBeCloseTo(3_500, 6);
			expect(overall?.p95).toBeCloseTo(5_750, 6);
			expect(overall?.p99).toBeCloseTo(5_950, 6);
		});

		it("is not the mean of the models' p99, and not the busiest model's own row", () => {
			const rows = [
				...Array.from({ length: 99 }, () => timed(1_000, { model: "a" })),
				timed(100_000, { model: "b" }),
			];
			const out = latency(rows);
			// Rank 98.01 of 0..99: 1 s plus 1% of the way to 100 s.
			expect(out.overall?.responses).toBe(100);
			expect(out.overall?.p50).toBe(1_000);
			expect(out.overall?.p95).toBe(1_000);
			expect(out.overall?.p99).toBeCloseTo(1_990, 6);
		});

		it("gives one timed response as every percentile", () => {
			expect(latency([timed(1_234)]).overall).toEqual({
				responses: 1,
				p50: 1_234,
				p95: 1_234,
				p99: 1_234,
			});
		});

		it("leaves an untimed response out, never counting it as 0", () => {
			const { overall } = latency([
				timed(2_000),
				pricedRow(),
				pricedRow({ model: "untimed" }),
				timed(4_000, { model: "other" }),
			]);
			expect(overall?.responses).toBe(2);
			expect(overall?.p50).toBe(3_000);
			expect(overall?.p95).toBeCloseTo(3_900, 6);
			expect(overall?.p99).toBeCloseTo(3_980, 6);
		});

		it("is null, not zeros, when responses exist but none is timed", () => {
			expect(
				latency([pricedRow(), pricedRow({ source: "other" })]).overall,
			).toBeNull();
		});

		it("covers the same window as the daily buckets", () => {
			const { overall } = latency(
				[
					timed(1_000, { timestamp: at(2026, 9, 16, 23) }),
					timed(2_000, { timestamp: at(2026, 9, 17, 0) }),
					timed(4_000, { model: "b", timestamp: at(2026, 9, 19, 23) }),
					timed(9_000, { timestamp: at(2026, 9, 20, 0) }),
				],
				3,
			);
			expect(overall).toMatchObject({ responses: 2, p50: 3_000 });
		});

		it("is the same whatever order the rows come in", () => {
			const rows = [7, 1, 9, 3, 5, 2, 8].map((s, i) =>
				timed(s * 1_000, {
					model: i % 3 === 0 ? "a" : i % 3 === 1 ? "b" : "c",
				}),
			);
			const forward = latency(rows).overall;
			expect(latency([...rows].reverse()).overall).toEqual(forward);
			expect(
				latency([
					rows[3],
					rows[0],
					rows[6],
					rows[1],
					rows[5],
					rows[2],
					rows[4],
				] as PricedRow[]).overall,
			).toEqual(forward);
			expect(forward?.p50).toBe(5_000);
		});

		it("merges many models of uneven sizes into the same figures as sorting every duration together", () => {
			const rows: PricedRow[] = [];
			const all: number[] = [];
			for (let m = 0; m < 7; m += 1) {
				for (let n = 0; n < 1 + m * 3; n += 1) {
					const ms = ((m + 1) * 7919 + n * 104_729) % 20_011;
					rows.push(timed(ms, { model: `m${m}` }));
					all.push(ms);
				}
			}
			all.sort((a, b) => a - b);
			const { overall } = latency(rows);
			expect(overall?.responses).toBe(all.length);
			expect(overall?.p50).toBeCloseTo(percentile(all, 0.5), 6);
			expect(overall?.p95).toBeCloseTo(percentile(all, 0.95), 6);
			expect(overall?.p99).toBeCloseTo(percentile(all, 0.99), 6);
		});
	});
});

describe("aggregateProjects", () => {
	const projects = (rows: PricedRow[], windowDays = 3) =>
		aggregateProjects(rows, windowDays, now());
	const inProject = (
		project: string,
		over: Parameters<typeof pricedRow>[0] = {},
	) => pricedRow({ project, ...over });

	it("has nothing to report for a window with no responses", () => {
		expect(projects([])).toEqual([]);
	});

	it("sums each project's responses, tokens and notional cost", () => {
		expect(
			projects([
				inProject("/work/a", { notionalCost: 1, tokens: { input: 10 } }),
				inProject("/work/a", {
					notionalCost: 0.5,
					tokens: { output: 5, cacheRead: 100 },
				}),
				inProject("/work/b", { notionalCost: 2, tokens: { reasoning: 7 } }),
			]),
		).toEqual([
			{ project: "/work/b", responses: 1, tokens: 7, notionalCost: 2 },
			{ project: "/work/a", responses: 2, tokens: 115, notionalCost: 1.5 },
		]);
	});

	it("files a response from a source with no project under 'unknown'", () => {
		expect(
			projects([
				inProject("/work/a", { notionalCost: 1 }),
				pricedRow({ notionalCost: 3 }),
				pricedRow({ notionalCost: 0.25 }),
			]),
		).toEqual([
			{ project: "unknown", responses: 2, tokens: 0, notionalCost: 3.25 },
			{ project: "/work/a", responses: 1, tokens: 0, notionalCost: 1 },
		]);
	});

	it("merges one project reported by two sources", () => {
		expect(
			projects([
				inProject("/work/a", { source: "claude", notionalCost: 1 }),
				inProject("/work/a", { source: "codex", notionalCost: 2 }),
			]),
		).toEqual([
			{ project: "/work/a", responses: 2, tokens: 0, notionalCost: 3 },
		]);
	});

	it("orders by cost, then tokens, then path", () => {
		expect(
			projects([
				inProject("/c", { notionalCost: 1, tokens: { input: 5 } }),
				inProject("/b", { notionalCost: 1, tokens: { input: 9 } }),
				inProject("/a", { notionalCost: 1, tokens: { input: 5 } }),
				inProject("/z", { notionalCost: 4 }),
			]).map((entry) => entry.project),
		).toEqual(["/z", "/b", "/a", "/c"]);
	});

	it("covers the same window as the daily buckets: rows outside its days are left out", () => {
		expect(
			projects(
				[
					inProject("/old", { timestamp: at(2026, 9, 16, 23) }),
					inProject("/first", { timestamp: at(2026, 9, 17, 0) }),
					inProject("/last", { timestamp: at(2026, 9, 19, 23) }),
					inProject("/future", { timestamp: at(2026, 9, 20, 0) }),
				],
				3,
			).map((entry) => entry.project),
		).toEqual(["/first", "/last"]);
	});
});

describe("aggregateSessions", () => {
	const sessions = (rows: PricedRow[], windowDays = 3) =>
		aggregateSessions(rows, windowDays, now());
	const inSession = (
		sessionId: string,
		over: Parameters<typeof pricedRow>[0] = {},
	) => pricedRow({ sessionId, ...over });

	it("has nothing to report for a window with no responses", () => {
		expect(sessions([])).toEqual([]);
	});

	it("sums a session's responses, tokens and notional cost, and says where and when it began", () => {
		expect(
			sessions([
				inSession("s1", {
					source: "claude",
					project: "/work/a",
					timestamp: at(2026, 9, 18, 10, 30),
					notionalCost: 1,
					tokens: { input: 10 },
				}),
				inSession("s1", {
					source: "claude",
					project: "/work/a",
					timestamp: at(2026, 9, 18, 11, 0),
					notionalCost: 0.5,
					tokens: { output: 5, cacheRead: 100 },
				}),
			]),
		).toEqual([
			{
				sessionId: "s1",
				source: "claude",
				project: "/work/a",
				start: at(2026, 9, 18, 10, 30).toISOString(),
				end: at(2026, 9, 18, 11, 0).toISOString(),
				responses: 2,
				tokens: 115,
				notionalCost: 1.5,
				models: [
					{
						provider: "anthropic",
						model: "claude-sonnet-4-5",
						responses: 2,
						tokens: 115,
						unpricedTokens: 0,
						notionalCost: 1.5,
					},
				],
			},
		]);
	});

	it("starts a session at its earliest response whatever order the rows come in", () => {
		const [session] = sessions([
			inSession("s1", { timestamp: at(2026, 9, 19, 9) }),
			inSession("s1", { timestamp: at(2026, 9, 18, 8) }),
			inSession("s1", { timestamp: at(2026, 9, 19, 7) }),
		]);
		expect(session?.start).toBe(at(2026, 9, 18, 8).toISOString());
	});

	describe("end (myusage-gow.79)", () => {
		it("is the latest response's completion, whatever order the rows are read in: 11:42, 09:15, 10:30 gives 09:15 to 11:42", () => {
			const [session] = sessions([
				inSession("s1", { timestamp: at(2026, 9, 18, 11, 42) }),
				inSession("s1", { timestamp: at(2026, 9, 18, 9, 15) }),
				inSession("s1", { timestamp: at(2026, 9, 18, 10, 30) }),
			]);
			expect(session?.start).toBe(at(2026, 9, 18, 9, 15).toISOString());
			expect(session?.end).toBe(at(2026, 9, 18, 11, 42).toISOString());
		});

		it("is kept apart for each session, even when their rows are interleaved", () => {
			const got = Object.fromEntries(
				sessions([
					inSession("a", { timestamp: at(2026, 9, 18, 10) }),
					inSession("b", { timestamp: at(2026, 9, 18, 8) }),
					inSession("a", { timestamp: at(2026, 9, 18, 12) }),
					inSession("b", { timestamp: at(2026, 9, 18, 9) }),
				]).map((entry) => [entry.sessionId, [entry.start, entry.end]]),
			);
			expect(got).toEqual({
				a: [
					at(2026, 9, 18, 10).toISOString(),
					at(2026, 9, 18, 12).toISOString(),
				],
				b: [at(2026, 9, 18, 8).toISOString(), at(2026, 9, 18, 9).toISOString()],
			});
		});

		it("is not moved by a row after the window or one before it", () => {
			const [session] = sessions(
				[
					inSession("s1", { timestamp: at(2026, 9, 16, 23) }),
					inSession("s1", { timestamp: at(2026, 9, 18, 9) }),
					inSession("s1", { timestamp: at(2026, 9, 19, 10) }),
					inSession("s1", { timestamp: at(2026, 9, 20, 0, 30) }),
					inSession("s1", { timestamp: at(2026, 9, 25, 12) }),
				],
				3,
			);
			expect(session?.start).toBe(at(2026, 9, 18, 9).toISOString());
			expect(session?.end).toBe(at(2026, 9, 19, 10).toISOString());
		});
	});

	it("takes the project from the earliest response that names one, else 'unknown'", () => {
		const bySession = (rows: PricedRow[]) =>
			Object.fromEntries(
				sessions(rows).map((entry) => [entry.sessionId, entry.project]),
			);
		expect(
			bySession([
				inSession("late", { timestamp: at(2026, 9, 19, 9), project: "/later" }),
				inSession("late", { timestamp: at(2026, 9, 18, 9), project: "/first" }),
				inSession("gap", { timestamp: at(2026, 9, 18, 9) }),
				inSession("gap", { timestamp: at(2026, 9, 18, 10), project: "/found" }),
				inSession("none", {}),
			]),
		).toEqual({ late: "/first", gap: "/found", none: "unknown" });
	});

	it("lists each model a session used with its own figures, costliest first, unpriced tokens flagged", () => {
		const [session] = sessions([
			inSession("s1", {
				model: "cheap",
				notionalCost: 1,
				tokens: { input: 10 },
			}),
			inSession("s1", {
				model: "dear",
				notionalCost: 4,
				tokens: { input: 20 },
			}),
			inSession("s1", {
				model: "dear",
				provider: "other",
				notionalCost: 4,
				tokens: { input: 20 },
			}),
			inSession("s1", {
				model: "aaa",
				notionalCost: 1,
				tokens: { input: 10 },
			}),
			inSession("s1", {
				model: "free",
				unpriced: true,
				tokens: { input: 7 },
			}),
		]);
		expect(
			session?.models.map((m) => [
				m.provider,
				m.model,
				m.responses,
				m.tokens,
				m.unpricedTokens,
				m.notionalCost,
			]),
		).toEqual([
			["anthropic", "dear", 1, 20, 0, 4],
			["other", "dear", 1, 20, 0, 4],
			["anthropic", "aaa", 1, 10, 0, 1],
			["anthropic", "cheap", 1, 10, 0, 1],
			["anthropic", "free", 1, 7, 7, 0],
		]);
	});

	it("ranks a session's models like the day drawer: cost, then tokens, then responses, then name", () => {
		const [session] = sessions([
			// Equal cost throughout, so only the later keys can order them.
			inSession("s1", { model: "few-tokens", tokens: { input: 10 } }),
			inSession("s1", { model: "many-tokens", tokens: { input: 30 } }),
			inSession("s1", { model: "one-response", tokens: { input: 20 } }),
			inSession("s1", { model: "two-responses", tokens: { input: 10 } }),
			inSession("s1", { model: "two-responses", tokens: { input: 10 } }),
		]);
		expect(session?.models.map((m) => m.model)).toEqual([
			"many-tokens",
			"two-responses",
			"one-response",
			"few-tokens",
		]);
	});

	it("puts one source's session before another's when nothing else tells them apart", () => {
		const bySource = (...order: string[]) =>
			sessions(
				order.map((source) => inSession("same", { source, notionalCost: 1 })),
			).map((entry) => entry.source);
		expect(bySource("codex", "claude")).toEqual(["claude", "codex"]);
		expect(bySource("claude", "codex")).toEqual(["claude", "codex"]);
	});

	it("keeps the same session id from two sources apart, even when their rows are interleaved", () => {
		expect(
			sessions([
				inSession("s1", {
					source: "claude",
					notionalCost: 1,
					timestamp: at(2026, 9, 18, 9),
				}),
				inSession("s1", {
					source: "codex",
					notionalCost: 2,
					timestamp: at(2026, 9, 18, 15),
				}),
				inSession("s1", {
					source: "claude",
					notionalCost: 1.5,
					timestamp: at(2026, 9, 18, 10),
				}),
			]).map((entry) => [
				entry.source,
				entry.responses,
				entry.notionalCost,
				entry.end,
			]),
		).toEqual([
			["claude", 2, 2.5, at(2026, 9, 18, 10).toISOString()],
			["codex", 1, 2, at(2026, 9, 18, 15).toISOString()],
		]);
	});

	describe("whatever order the rows were read in", () => {
		// 0.7 + 0.1 + 0.2 is 1 and 0.7 + 0.2 + 0.1 is 0.9999999999999999: a sum of floats depends on
		// its order, so a session's cost is summed in time order, as it always has been.
		// Built as the test runs, not as the file loads: the zone the times are read in is set by then.
		const early = () => at(2026, 9, 18, 9);
		const late = () => at(2026, 9, 18, 10);
		const last = () => at(2026, 9, 18, 11);
		const response = (timestamp: Date, notionalCost: number, id = "s1") =>
			inSession(id, { model: "m1", timestamp, notionalCost });

		it("sums a session's cost, and each of its models', in time order", () => {
			const [a, b, c] = [
				response(early(), 0.7),
				response(late(), 0.1),
				response(last(), 0.2),
			] as [PricedRow, PricedRow, PricedRow];
			for (const rows of [
				[a, b, c],
				[b, a, c],
				[c, b, a],
				// Arrival order sums 0.7 + 0.2 + 0.1, which is not 1: this one is what tells a
				// session summed in time order from one summed as the rows came.
				[a, c, b],
			]) {
				const [session] = sessions(rows);
				expect(session?.notionalCost).toBe(1);
				expect(session?.models.map((m) => m.notionalCost)).toEqual([1]);
			}
		});

		it("sums two responses at the same moment in the order they arrived", () => {
			const cost = (...rows: PricedRow[]) => sessions(rows)[0]?.notionalCost;
			expect(
				cost(
					response(late(), 0.2),
					response(late(), 0.1),
					response(early(), 0.7),
				),
			).toBe(0.7 + 0.2 + 0.1);
			expect(
				cost(
					response(late(), 0.1),
					response(late(), 0.2),
					response(early(), 0.7),
				),
			).toBe(0.7 + 0.1 + 0.2);
		});

		it("leaves a session whose rows were in order, beside one that was not, as it was", () => {
			const steady = (timestamp: Date, cost: number) =>
				inSession("steady", { model: "m2", notionalCost: cost, timestamp });
			const got = sessions([
				steady(early(), 0.7),
				response(late(), 0.1),
				steady(late(), 0.1),
				response(early(), 0.7),
				steady(last(), 0.2),
				response(last(), 0.2),
			]);
			expect(
				got.map((s) => [s.sessionId, s.notionalCost, s.models[0]?.model]),
			).toEqual([
				["s1", 1, "m1"],
				["steady", 1, "m2"],
			]);
		});
	});

	it("orders by cost, then tokens, then start, then session id", () => {
		expect(
			sessions([
				inSession("e", { notionalCost: 1, tokens: { input: 5 } }),
				inSession("d", { notionalCost: 1, tokens: { input: 9 } }),
				inSession("c", {
					notionalCost: 1,
					tokens: { input: 5 },
					timestamp: at(2026, 9, 18, 9),
				}),
				inSession("b", { notionalCost: 1, tokens: { input: 5 } }),
				inSession("z", { notionalCost: 4 }),
			]).map((entry) => entry.sessionId),
		).toEqual(["z", "d", "c", "b", "e"]);
	});

	it("keeps only the TOP_SESSIONS costliest", () => {
		const rows = Array.from({ length: TOP_SESSIONS + 3 }, (_, i) =>
			inSession(`s${i}`, { notionalCost: i }),
		);
		const top = sessions(rows);
		expect(top).toHaveLength(TOP_SESSIONS);
		expect(top[0]?.sessionId).toBe(`s${TOP_SESSIONS + 2}`);
		expect(top.at(-1)?.sessionId).toBe("s3");
	});

	it("covers the same window as the daily buckets: rows outside its days are left out", () => {
		expect(
			sessions(
				[
					inSession("old", { timestamp: at(2026, 9, 16, 23) }),
					inSession("first", { timestamp: at(2026, 9, 17, 0) }),
					inSession("last", { timestamp: at(2026, 9, 19, 23) }),
					inSession("future", { timestamp: at(2026, 9, 20, 0) }),
				],
				3,
			).map((entry) => entry.sessionId),
		).toEqual(["first", "last"]);
	});

	it("counts only a session's in-window responses, so a session that began before the window starts at its first one inside it", () => {
		const [session] = sessions(
			[
				inSession("s1", { timestamp: at(2026, 9, 16, 9), notionalCost: 100 }),
				inSession("s1", { timestamp: at(2026, 9, 18, 9), notionalCost: 1 }),
			],
			3,
		);
		expect(session?.responses).toBe(1);
		expect(session?.notionalCost).toBe(1);
		expect(session?.start).toBe(at(2026, 9, 18, 9).toISOString());
	});
});

describe("aggregateBreakdown", () => {
	const breakdown = (rows: PricedRow[], windowDays = 3) =>
		aggregateBreakdown(rows, windowDays, now());

	it("has nothing to report for a window with no responses", () => {
		expect(breakdown([])).toEqual([]);
	});

	it("sums each day's responses, the five token buckets and notional cost per source and model", () => {
		expect(
			breakdown([
				pricedRow({
					timestamp: at(2026, 9, 19, 9),
					notionalCost: 0.5,
					tokens: { input: 10, output: 20, cacheRead: 30 },
				}),
				pricedRow({
					timestamp: at(2026, 9, 19, 14),
					notionalCost: 0.25,
					tokens: { output: 1, reasoning: 2, cacheWrite: 3 },
				}),
			]),
		).toEqual([
			{
				day: "2026-09-19",
				source: "opencode",
				provider: "anthropic",
				model: "claude-sonnet-4-5",
				responses: 2,
				input: 10,
				output: 21,
				cacheRead: 30,
				cacheWrite: 3,
				reasoning: 2,
				notionalCost: 0.75,
				unpricedTokens: 0,
			},
		]);
	});

	it("counts only the tokens of an unpriced response as unpriced, beside the cost of the priced one", () => {
		const [line, ...rest] = breakdown([
			pricedRow({
				timestamp: at(2026, 9, 19, 9),
				notionalCost: 0.5,
				tokens: { input: 400, output: 600 },
			}),
			pricedRow({
				timestamp: at(2026, 9, 19, 10),
				notionalCost: 0,
				unpriced: true,
				tokens: { input: 1000, cacheRead: 500, reasoning: 500 },
			}),
		]);
		expect(rest).toEqual([]);
		expect(line?.notionalCost).toBe(0.5);
		expect(line?.input).toBe(1400);
		expect(line?.unpricedTokens).toBe(2000);
	});

	it("keeps each line's unpriced tokens to its own model and day, and 0 where every response was priced", () => {
		const out = breakdown([
			pricedRow({
				model: "known",
				unpriced: false,
				toolsReported: true,
				tokens: { input: 10 },
				notionalCost: 0,
			}),
			pricedRow({
				model: "unknown",
				unpriced: true,
				tokens: { input: 7 },
			}),
			pricedRow({
				model: "unknown",
				timestamp: at(2026, 9, 18),
				unpriced: true,
				tokens: { output: 3 },
			}),
		]);
		expect(out.map((r) => [r.day, r.model, r.unpricedTokens])).toEqual([
			["2026-09-18", "unknown", 3],
			["2026-09-19", "known", 0],
			["2026-09-19", "unknown", 7],
		]);
	});

	it("keeps a source, a provider and a model apart on the same day", () => {
		const out = breakdown([
			pricedRow({ source: "claude" }),
			pricedRow({ source: "codex" }),
			pricedRow({ provider: "bedrock" }),
			pricedRow({ model: "other" }),
		]);
		expect(
			out.map((r) => [r.source, r.provider, r.model, r.responses]),
		).toEqual([
			["claude", "anthropic", "claude-sonnet-4-5", 1],
			["codex", "anthropic", "claude-sonnet-4-5", 1],
			["opencode", "anthropic", "other", 1],
			["opencode", "bedrock", "claude-sonnet-4-5", 1],
		]);
	});

	it("keeps one model's days apart: a row per day, each with that day's own figures", () => {
		const out = breakdown([
			pricedRow({
				timestamp: at(2026, 9, 19, 9),
				model: "a",
				notionalCost: 2,
				tokens: { input: 7 },
			}),
			pricedRow({
				timestamp: at(2026, 9, 18, 9),
				model: "a",
				notionalCost: 1,
				tokens: { input: 3 },
			}),
			pricedRow({
				timestamp: at(2026, 9, 19, 15),
				model: "a",
				notionalCost: 4,
				tokens: { input: 5 },
			}),
		]);
		expect(
			out.map((r) => [r.day, r.model, r.responses, r.input, r.notionalCost]),
		).toEqual([
			["2026-09-18", "a", 1, 3, 1],
			["2026-09-19", "a", 2, 12, 6],
		]);
	});

	it("orders a day's rows by source whatever order they arrived in", () => {
		const out = breakdown([
			pricedRow({ source: "codex" }),
			pricedRow({ source: "claude" }),
		]);
		expect(out.map((r) => r.source)).toEqual(["claude", "codex"]);
	});

	it("orders by day, oldest first, then source, provider and model; quiet days have no row", () => {
		const out = breakdown([
			pricedRow({ timestamp: at(2026, 9, 19), model: "b" }),
			pricedRow({ timestamp: at(2026, 9, 17), model: "z" }),
			pricedRow({ timestamp: at(2026, 9, 19), model: "a" }),
		]);
		expect(out.map((r) => [r.day, r.model])).toEqual([
			["2026-09-17", "z"],
			["2026-09-19", "a"],
			["2026-09-19", "b"],
		]);
	});

	it("covers the same window as the daily buckets: rows outside its days are left out", () => {
		expect(
			breakdown(
				[
					pricedRow({ timestamp: at(2026, 9, 16, 23), model: "old" }),
					pricedRow({ timestamp: at(2026, 9, 17, 0), model: "first" }),
					pricedRow({ timestamp: at(2026, 9, 19, 23), model: "last" }),
					pricedRow({ timestamp: at(2026, 9, 20, 0), model: "future" }),
				],
				3,
			).map((r) => r.model),
		).toEqual(["first", "last"]);
	});

	it("adds up to the daily buckets' totals: responses, tokens and notional cost", () => {
		const rows = [
			pricedRow({
				timestamp: at(2026, 9, 17),
				notionalCost: 1.5,
				tokens: { input: 7, output: 3 },
			}),
			pricedRow({
				timestamp: at(2026, 9, 18),
				source: "claude",
				notionalCost: 2,
				tokens: { cacheRead: 100, reasoning: 5 },
			}),
			pricedRow({
				timestamp: at(2026, 9, 18),
				model: "m2",
				notionalCost: 0.25,
				tokens: { cacheWrite: 9 },
			}),
		];
		const totals = periodTotals(aggregateDaily(rows, 3, now()));
		const out = breakdown(rows);
		const sum = (pick: (r: (typeof out)[number]) => number) =>
			out.reduce((n, r) => n + pick(r), 0);
		expect(sum((r) => r.responses)).toBe(totals.responses);
		expect(
			sum((r) => r.input + r.output + r.cacheRead + r.cacheWrite + r.reasoning),
		).toBe(totals.tokens);
		expect(sum((r) => r.notionalCost)).toBeCloseTo(totals.notionalCost, 10);
	});
});

// The rate cards aggregateWindow hands the Rates block (myusage-gow.51).
describe("aggregateWindow: rate cards (myusage-gow.51)", () => {
	const card = (model: string, input: number): PricedRow["rateCard"] => ({
		provider: "anthropic",
		model,
		rates: {
			input,
			output: input * 5,
			cacheRead: null,
			cacheWrite: null,
			reasoning: null,
		},
		tableKey: model,
		listPrice: false,
		overridden: false,
	});
	const made = (model: string, input: number, day: number, source = "claude") =>
		pricedRow({
			source,
			model,
			rateCard: card(model, input),
			tokens: { input: 10 },
			timestamp: at(2026, 9, day, 12),
		});
	const NOW_ = at(2026, 9, 19, 13);
	// A 7-day window is the 13th to the 19th; the one before it, the 6th to the 12th.
	const rows = [
		made("today", 3, 19),
		made("today", 3, 17),
		made("midweek", 4, 15, "codex"),
		made("before", 5, 10),
		made("long-ago", 6, 1),
	];

	it("holds the card of each model with a response in the window, once, and of no model outside it", () => {
		const { rates } = aggregateWindow(tabulate(rows), 7, NOW_, null);
		expect(rates.map((r) => r.model).sort()).toEqual(["midweek", "today"]);
		expect(rates.find((r) => r.model === "today")?.rates?.input).toBe(3);
		expect(rates.find((r) => r.model === "midweek")?.rates?.input).toBe(4);
	});

	it("holds the cards of the source's own models when filtered to one", () => {
		const { rates } = aggregateWindow(tabulate(rows), 7, NOW_, "codex");
		expect(rates.map((r) => r.model)).toEqual(["midweek"]);
	});

	it("holds no card for a window with no responses", () => {
		expect(
			aggregateWindow(tabulate(rows), 3, at(2026, 9, 25), null).rates,
		).toEqual([]);
	});
});

// What each model's tokens were, over its priced responses only (myusage-gow.52): the By Model
// table multiplies them by the model's rates to say what its cost went on.
describe("aggregateWindow: priced tokens (myusage-gow.52)", () => {
	const NOW_ = at(2026, 9, 19, 13);
	const made = (
		model: string,
		tokens: Partial<PricedRow["tokens"]>,
		over: Partial<PricedRow> = {},
	) =>
		pricedRow({
			model,
			tokens,
			notionalCost: 1,
			timestamp: at(2026, 9, 19, 12),
			...over,
		});
	const pricedOf = (rows: PricedRow[], source: string | null = null) =>
		aggregateWindow(tabulate(rows), 7, NOW_, source).pricedTokens;

	it("sums each of the five buckets per model, over the window's priced responses", () => {
		const got = pricedOf([
			made("a", {
				input: 1,
				output: 2,
				reasoning: 3,
				cacheRead: 4,
				cacheWrite: 5,
			}),
			made(
				"a",
				{ input: 10, output: 20, reasoning: 30, cacheRead: 40, cacheWrite: 50 },
				{
					timestamp: at(2026, 9, 15, 8),
				},
			),
			made("b", { cacheRead: 7 }),
		]);
		expect(got).toEqual([
			{
				provider: "anthropic",
				model: "a",
				input: 11,
				output: 22,
				reasoning: 33,
				cacheRead: 44,
				cacheWrite: 55,
			},
			{
				provider: "anthropic",
				model: "b",
				input: 0,
				output: 0,
				reasoning: 0,
				cacheRead: 7,
				cacheWrite: 0,
			},
		]);
	});

	it("lists, per model and threshold, the buckets of the responses priced at a long-context tier, inside the model's totals, and leaves the key off a model with none", () => {
		const got = pricedOf([
			made("a", { input: 1, output: 2 }),
			made("a", { input: 1000 }, { longContextThreshold: 512_000 }),
			made(
				"a",
				{ input: 10, cacheRead: 20, cacheWrite: 30, cacheWrite1h: 5 },
				{ longContextThreshold: 200_000 },
			),
			made(
				"a",
				{ input: 100, output: 50, cacheWrite: 7 },
				{ longContextThreshold: 200_000 },
			),
			made(
				"a",
				{ input: 9999 },
				{ longContextThreshold: 200_000, unpriced: true, notionalCost: 0 },
			),
			made("b", { input: 3 }),
		]);
		const a = got.find((g) => g.model === "a");
		expect(a).toMatchObject({ input: 1111, output: 52, cacheRead: 20 });
		expect(a?.tiers).toEqual([
			{
				threshold: 200_000,
				input: 110,
				output: 50,
				reasoning: 0,
				cacheRead: 20,
				cacheWrite: 37,
				cacheWrite1h: 5,
			},
			{
				threshold: 512_000,
				input: 1000,
				output: 0,
				reasoning: 0,
				cacheRead: 0,
				cacheWrite: 0,
			},
		]);
		expect(got.find((g) => g.model === "b")).not.toHaveProperty("tiers");
	});

	it("sums the 1-hour part of the cache writes per model over priced responses, capped at each response's writes, and leaves it off a model with none", () => {
		const got = pricedOf([
			made("a", { cacheWrite: 1000, cacheWrite1h: 600 }),
			made("a", { cacheWrite: 100, cacheWrite1h: 900 }),
			made("a", { cacheWrite: 50 }),
			made(
				"a",
				{ cacheWrite: 7000, cacheWrite1h: 7000 },
				{ unpriced: true, notionalCost: 0 },
			),
			made("b", { cacheWrite: 10 }),
		]);
		expect(got.find((g) => g.model === "a")).toMatchObject({
			cacheWrite: 1150,
			cacheWrite1h: 700,
		});
		expect(got.find((g) => g.model === "b")).not.toHaveProperty("cacheWrite1h");
	});

	it("adds nothing for a response left unpriced, whichever bucket had no rate", () => {
		const unpriced = (tokens: Partial<PricedRow["tokens"]>) =>
			made("a", tokens, { unpriced: true, notionalCost: 0 });
		const got = pricedOf([
			made("a", { input: 1, output: 2 }),
			// Has input tokens the model has a rate for, but its cache-write tokens have none: the
			// whole response is unpriced, so its input counts for nothing here either.
			unpriced({ input: 100, cacheWrite: 900 }),
			unpriced({ output: 1000, reasoning: 5, cacheRead: 6 }),
		]);
		expect(got).toEqual([
			{
				provider: "anthropic",
				model: "a",
				input: 1,
				output: 2,
				reasoning: 0,
				cacheRead: 0,
				cacheWrite: 0,
			},
		]);
	});

	it("lists a model whose responses are all unpriced, with every bucket zero", () => {
		expect(
			pricedOf([
				made("a", { input: 100 }, { unpriced: true, notionalCost: 0 }),
			]),
		).toEqual([
			{
				provider: "anthropic",
				model: "a",
				input: 0,
				output: 0,
				reasoning: 0,
				cacheRead: 0,
				cacheWrite: 0,
			},
		]);
	});

	it("keeps one model under two providers apart", () => {
		const got = pricedOf([
			made("m", { input: 1 }, { provider: "p" }),
			made("m", { input: 2 }, { provider: "q" }),
		]);
		expect(got.map((g) => [g.provider, g.input])).toEqual([
			["p", 1],
			["q", 2],
		]);
	});

	it("counts the source asked for and no other", () => {
		const rows = [
			made("a", { input: 1 }, { source: "claude" }),
			made("a", { input: 20 }, { source: "codex" }),
			made("b", { input: 300 }, { source: "codex" }),
		];
		expect(pricedOf(rows, "codex").map((g) => [g.model, g.input])).toEqual([
			["a", 20],
			["b", 300],
		]);
		expect(pricedOf(rows, "claude").map((g) => [g.model, g.input])).toEqual([
			["a", 1],
		]);
		expect(pricedOf(rows).map((g) => [g.model, g.input])).toEqual([
			["a", 21],
			["b", 300],
		]);
	});

	it("leaves out a model with no response in the window, and holds nothing for an empty window", () => {
		expect(
			pricedOf([
				made("old", { input: 1 }, { timestamp: at(2026, 8, 1, 12) }),
				made("new", { input: 2 }),
			]).map((g) => g.model),
		).toEqual(["new"]);
		expect(pricedOf([])).toEqual([]);
	});
});

// aggregateWindow is what the data route calls: every section from one pass over the rows
// (myusage-gow.29). Each of its figures must be the one the section's own function gives, and the
// previous window's totals what summing that window's own daily buckets gives.
describe("aggregateWindow", () => {
	/** A few hundred rows of every kind the sections tell apart, over 12 days around "now". */
	function variedRows(): PricedRow[] {
		const models = [
			["anthropic", "claude-sonnet-4-5"],
			["anthropic", "claude-opus-4-5"],
			["openai", "gpt-5"],
			["openai", "gpt-5-mini"],
		] as const;
		const sources = ["opencode", "claude", "codex"] as const;
		const tools = ["Read", "Edit", "Bash"];
		return Array.from({ length: 360 }, (_, i): PricedRow => {
			const [provider, model] = models[
				Math.floor(i / 3) % models.length
			] as readonly [string, string];
			const source = sources[i % sources.length] as string;
			const row = pricedRow({
				source,
				provider,
				model,
				// 12 days from the 8th to the 19th of September, noon to evening.
				timestamp: at(
					2026,
					9,
					8 + (Math.floor(i / 5) % 12),
					12 + (i % 7),
					i % 60,
				),
				sessionId: `${source}-s${i % 17}`,
				messageId: `m${i}`,
				notionalCost: ((i * 37) % 100) / 100,
				unpriced: i % 11 === 0,
				tokens: {
					input: (i * 13) % 500,
					output: (i * 7) % 300,
					reasoning: source === "claude" ? 0 : (i * 3) % 50,
					cacheRead: (i * 101) % 4000,
					cacheWrite: (i * 5) % 80,
				},
			});
			if (i % 5 !== 0) row.project = `/work/p${i % 4}`;
			if (i % 3 !== 0) row.durationMs = 500 + ((i * 97) % 9000);
			if (source === "claude") row.reasoningUnreported = true;
			if (i % 13 === 0) row.overridden = true;
			if (source !== "opencode") {
				row.toolsReported = true;
				if (i % 4 !== 0) {
					row.toolCalls = tools.slice(0, 1 + (i % 3));
				}
			}
			if (source === "claude") {
				row.skillsReported = true;
				if (i % 6 === 1) row.skill = i % 12 === 1 ? "deslop" : "dataviz";
				if (i % 9 === 1) row.skillInvocations = ["loop", "deslop"];
			}
			return row;
		});
	}

	const WINDOW = 5;
	const NOW = () => at(2026, 9, 19, 15, 30);

	it("runs every section in one sweep and gets what each gets run alone (the sections share their collectors, so each is checked on its own terms in its own tests)", () => {
		const rows = variedRows();
		const got = aggregateWindow(tabulate(rows), WINDOW, NOW(), null);
		expect(got.days).toEqual(aggregateDaily(rows, WINDOW, NOW()));
		expect(got.efficiency).toEqual(aggregateTokenMix(rows, WINDOW, NOW()));
		expect(got.skills).toEqual(aggregateSkills(rows, WINDOW, NOW()));
		expect(got.latency).toEqual(aggregateLatency(rows, WINDOW, NOW()));
		expect(got.projects).toEqual(aggregateProjects(rows, WINDOW, NOW()));
		expect(got.sessions).toEqual(aggregateSessions(rows, WINDOW, NOW()));
		expect(got.breakdown).toEqual(aggregateBreakdown(rows, WINDOW, NOW()));
		// Something to compare: the rows really did reach every section.
		expect(got.days.at(-1)?.responses).toBeGreaterThan(0);
		expect(got.efficiency.toolCalls.length).toBeGreaterThan(0);
		expect(got.skills.bySkill.length).toBeGreaterThan(0);
		expect(got.latency.byModel.length).toBeGreaterThan(0);
		expect(got.projects.length).toBeGreaterThan(1);
		expect(got.sessions).toHaveLength(TOP_SESSIONS);
		expect(got.breakdown.length).toBeGreaterThan(WINDOW);
	});

	describe("sessionCount", () => {
		// 12 sessions of source A and 2 of B with a response in the 5-day window, and 3 sessions
		// whose only responses fall before it: a count of the sessions listed gives 10, one of every
		// session in the table gives 17.
		const sessionRows = () => {
			const inWindow = (source: string, id: string, cost: number) =>
				pricedRow({
					source,
					sessionId: id,
					timestamp: at(2026, 9, 18, 10),
					notionalCost: cost,
					tokens: { input: 1 },
				});
			return [
				...Array.from({ length: 12 }, (_, i) =>
					inWindow("claude", `a${i}`, i + 1),
				),
				inWindow("codex", "b0", 20),
				inWindow("codex", "b1", 21),
				...Array.from({ length: 3 }, (_, i) =>
					pricedRow({
						source: "claude",
						sessionId: `old${i}`,
						timestamp: at(2026, 9, 1, 10),
						notionalCost: 100,
					}),
				),
				// One session with a response before the window and one inside counts once.
				pricedRow({
					source: "claude",
					sessionId: "a0",
					timestamp: at(2026, 9, 1, 10),
				}),
				pricedRow({
					source: "claude",
					sessionId: "a0",
					timestamp: at(2026, 9, 18, 11),
				}),
			];
		};

		it("counts the sessions with a response in the window, not the ones listed and not every session in the table", () => {
			const all = aggregateWindow(tabulate(sessionRows()), WINDOW, NOW(), null);
			expect(all.sessionCount).toBe(14);
			expect(all.sessions).toHaveLength(TOP_SESSIONS);
		});

		it("counts only the chosen source's sessions", () => {
			const claude = aggregateWindow(
				tabulate(sessionRows()),
				WINDOW,
				NOW(),
				"claude",
			);
			expect(claude.sessionCount).toBe(12);
			expect(claude.sessions).toHaveLength(TOP_SESSIONS);
			const codex = aggregateWindow(
				tabulate(sessionRows()),
				WINDOW,
				NOW(),
				"codex",
			);
			expect(codex.sessionCount).toBe(2);
			expect(codex.sessions).toHaveLength(2);
		});

		it("counts a session id used by two sources as two sessions", () => {
			const rows = ["claude", "codex"].map((source) =>
				pricedRow({ source, sessionId: "same", timestamp: at(2026, 9, 18) }),
			);
			expect(
				aggregateWindow(tabulate(rows), WINDOW, NOW(), null).sessionCount,
			).toBe(2);
		});

		it("is 0 for a window with no responses, even when the table holds sessions from before it", () => {
			const before = sessionRows().filter((row) =>
				String(row.sessionId).startsWith("old"),
			);
			expect(before).toHaveLength(3);
			const got = aggregateWindow(tabulate(before), WINDOW, NOW(), null);
			expect(got.sessionCount).toBe(0);
			expect(got.sessions).toHaveLength(0);
		});
	});

	it("sends each day's tool counts beside the days, the same as aggregateToolDays alone, and they add up to the window's tool counts", () => {
		const rows = variedRows();
		const got = aggregateWindow(tabulate(rows), WINDOW, NOW(), null);
		expect(got.toolDays).toEqual(aggregateToolDays(rows, WINDOW, NOW()));
		expect(got.toolDays.map((d) => d.day)).toEqual(got.days.map((d) => d.day));
		// Something to compare: some day had a source that records tools, and some did not call one.
		expect(got.efficiency.toolReportingResponses).toBeGreaterThan(0);
		expect(got.efficiency.toolUsingResponses).toBeLessThan(
			got.efficiency.toolReportingResponses,
		);
		expect(got.toolDays.reduce((n, d) => n + d.toolReportingResponses, 0)).toBe(
			got.efficiency.toolReportingResponses,
		);
		expect(got.toolDays.reduce((n, d) => n + d.toolUsingResponses, 0)).toBe(
			got.efficiency.toolUsingResponses,
		);
	});

	it("with a source, counts only that source's responses in each day's tool counts, and none for a source that records no tools", () => {
		const rows = variedRows();
		const all = aggregateWindow(tabulate(rows), WINDOW, NOW(), null);
		const claude = aggregateWindow(tabulate(rows), WINDOW, NOW(), "claude");
		expect(claude.toolDays).toEqual(
			aggregateToolDays(
				rows.filter((r) => r.source === "claude"),
				WINDOW,
				NOW(),
			),
		);
		const sum = (days: { toolReportingResponses: number }[]) =>
			days.reduce((n, d) => n + d.toolReportingResponses, 0);
		expect(sum(claude.toolDays)).toBeGreaterThan(0);
		expect(sum(claude.toolDays)).toBeLessThan(sum(all.toolDays));
		// opencode records no tool calls: its days stay, with zeros.
		const opencode = aggregateWindow(tabulate(rows), WINDOW, NOW(), "opencode");
		expect(opencode.toolDays).toHaveLength(WINDOW);
		expect(
			opencode.toolDays.every(
				(d) => d.toolReportingResponses === 0 && d.toolUsingResponses === 0,
			),
		).toBe(true);
	});

	it("totals the window just before it, exactly as summing that window's own days does", () => {
		const rows = variedRows();
		const { previous } = aggregateWindow(tabulate(rows), WINDOW, NOW(), null);
		expect(previous).toEqual(
			periodTotals(
				aggregateDaily(rows, WINDOW, previousWindowEnd(NOW(), WINDOW)),
			),
		);
		expect(previous.responses).toBeGreaterThan(0);
	});

	it("takes the previous window from the day before the window to as many days back, and nothing else", () => {
		const row = (day: number) => pricedRow({ timestamp: at(2026, 9, day) });
		// Window: the 15th to the 19th. Previous: the 10th to the 14th. The 9th is before both.
		const { days, previous } = aggregateWindow(
			tabulate([row(9), row(10), row(14), row(15), row(19), row(20)]),
			WINDOW,
			NOW(),
			null,
		);
		expect(days.map((d) => d.responses)).toEqual([1, 0, 0, 0, 1]);
		expect(previous.responses).toBe(2);
	});

	it("with a source, marks a model list-priced only when a list-priced response of that source is on show", () => {
		const rows = [
			pricedRow({
				source: "claude",
				tokens: { input: 10 },
				priceLabel: FIRST_PARTY_FALLBACK_LABEL,
			}),
			pricedRow({ source: "codex", tokens: { input: 10 } }),
		];
		const marked = (source: string | null) =>
			seriesOf(
				aggregateWindow(tabulate(rows), WINDOW, NOW(), source).days.at(-1),
			)[0]?.listPriced;
		expect(marked(null)).toBe(true);
		expect(marked("claude")).toBe(true);
		expect(marked("codex")).toBeUndefined();
	});

	it("with a source, counts only that source's rows, in every section and in the previous window", () => {
		const rows = variedRows();
		const claude = rows.filter((r) => r.source === "claude");
		const all = aggregateWindow(tabulate(rows), WINDOW, NOW(), null);
		const got = aggregateWindow(tabulate(rows), WINDOW, NOW(), "claude");
		const only = aggregateWindow(tabulate(claude), WINDOW, NOW(), null);
		expect(got).toEqual(only);
		expect(got.previous.responses).toBeGreaterThan(0);
		// The filter really left rows out, per model as in total.
		expect(got.previous.responses).toBeLessThan(all.previous.responses);
		expect(got.previousByModel.length).toBeGreaterThan(0);
		expect(
			got.days.every((d) =>
				Object.keys(d.bySource).every((k) => k === "claude"),
			),
		).toBe(true);
	});

	it("with a source, counts only that source's timed responses in the response time buckets", () => {
		const rows = [
			pricedRow({ source: "claude", durationMs: 1_000 }),
			pricedRow({ source: "opencode", durationMs: 3_000 }),
			pricedRow({ source: "opencode", durationMs: 3_500 }),
			pricedRow({ source: "opencode" }),
		];
		const buckets = (source: string | null) =>
			aggregateWindow(tabulate(rows), WINDOW, NOW(), source).latency.buckets;
		expect(buckets(null)).toEqual([1, 2, 0, 0, 0, 0, 0]);
		expect(buckets("opencode")).toEqual([0, 2, 0, 0, 0, 0, 0]);
		expect(buckets("claude")).toEqual([1, 0, 0, 0, 0, 0, 0]);
	});

	it("with a source, classes only that source's timed responses by cache behaviour", () => {
		const row = (source: string, ms: number, read: number, written: number) =>
			pricedRow({
				source,
				durationMs: ms,
				tokens: {
					input: 5_000,
					output: 300,
					cacheRead: read,
					cacheWrite: written,
				},
			});
		const rows = [
			row("claude", 1_000, 1_000, 0),
			row("opencode", 3_000, 1_000, 0),
			row("opencode", 5_000, 0, 700),
			row("opencode", 7_000, 0, 0),
			pricedRow({ source: "opencode", tokens: { cacheRead: 1_000 } }),
		];
		const byCache = (source: string | null) =>
			aggregateWindow(
				tabulate(rows),
				WINDOW,
				NOW(),
				source,
			).latency.byCacheBehavior.map((e) => [e.behavior, e.responses, e.p50]);
		expect(byCache(null)).toEqual([
			["none", 1, 7_000],
			["hit", 2, 2_000],
			["mixed", 0, 0],
			["miss", 1, 5_000],
		]);
		expect(byCache("opencode")).toEqual([
			["none", 1, 7_000],
			["hit", 1, 3_000],
			["mixed", 0, 0],
			["miss", 1, 5_000],
		]);
		expect(byCache("claude")).toEqual([
			["none", 0, 0],
			["hit", 1, 1_000],
			["mixed", 0, 0],
			["miss", 0, 0],
		]);
	});

	it("a source no row carries is all of them, as the data route answers an edited link", () => {
		const rows = variedRows();
		const table = tabulate(rows);
		expect(aggregateWindow(table, WINDOW, NOW(), "gemini")).toEqual(
			aggregateWindow(table, WINDOW, NOW(), null),
		);
	});

	it("ignores a row whose time is not a time, as every section does", () => {
		const rows = [
			pricedRow({ timestamp: new Date(Number.NaN), notionalCost: 9 }),
			pricedRow({ timestamp: at(2026, 9, 19), notionalCost: 1 }),
		];
		const got = aggregateWindow(tabulate(rows), WINDOW, NOW(), null);
		expect(got.days.at(-1)?.responses).toBe(1);
		expect(got.previous.responses).toBe(0);
		expect(got.efficiency.responses).toBe(1);
	});

	// The previous window's figures per model (myusage-gow.40): what the By Model table compares
	// each row against. The same pass that totals the previous window, so they are the same rows.
	describe("the previous window per model", () => {
		/** What each model made in `days`, summed, by "provider/model". */
		function sumsOf(days: DayBucket[]) {
			const sums = new Map<
				string,
				{ notionalCost: number; tokens: number; responses: number }
			>();
			for (const day of days) {
				for (const series of Object.values(day.byModel)) {
					const key = `${series.provider}/${series.model}`;
					const sum = sums.get(key) ?? {
						notionalCost: 0,
						tokens: 0,
						responses: 0,
					};
					sum.notionalCost += series.notionalCost;
					sum.tokens += series.tokens;
					sum.responses += series.responses;
					sums.set(key, sum);
				}
			}
			return sums;
		}

		const byName = <T extends { provider: string; model: string }>(list: T[]) =>
			Object.fromEntries(list.map((m) => [`${m.provider}/${m.model}`, m]));

		it("gives each model's cost, tokens and responses in the window just before, what summing that window's own days gives", () => {
			const rows = variedRows();
			const { previousByModel } = aggregateWindow(
				tabulate(rows),
				WINDOW,
				NOW(),
				null,
			);
			const expected = sumsOf(
				aggregateDaily(rows, WINDOW, previousWindowEnd(NOW(), WINDOW)),
			);
			expect(expected.size).toBeGreaterThan(1);
			expect(previousByModel).toHaveLength(expected.size);
			const got = byName(previousByModel);
			for (const [key, sum] of expected) {
				expect(got[key]?.tokens).toBe(sum.tokens);
				expect(got[key]?.responses).toBe(sum.responses);
				expect(got[key]?.notionalCost).toBeCloseTo(sum.notionalCost, 10);
			}
		});

		it("adds up to the previous total the payload already carries, in cost, tokens and responses", () => {
			const { previous, previousByModel } = aggregateWindow(
				tabulate(variedRows()),
				WINDOW,
				NOW(),
				null,
			);
			expect(previousByModel.length).toBeGreaterThan(1);
			const sum = (pick: (m: (typeof previousByModel)[number]) => number) =>
				previousByModel.reduce((n, m) => n + pick(m), 0);
			expect(previous.responses).toBeGreaterThan(0);
			expect(sum((m) => m.responses)).toBe(previous.responses);
			expect(sum((m) => m.tokens)).toBe(previous.tokens);
			expect(sum((m) => m.notionalCost)).toBeCloseTo(previous.notionalCost, 10);
		});

		it("lists a model used only in the previous window, and not one used only in this one", () => {
			const { days, previousByModel } = aggregateWindow(
				tabulate([
					// Window: the 15th to the 19th. Previous: the 10th to the 14th.
					pricedRow({
						model: "retired",
						timestamp: at(2026, 9, 11),
						notionalCost: 2,
						tokens: { input: 70 },
					}),
					pricedRow({
						model: "retired",
						timestamp: at(2026, 9, 13),
						notionalCost: 3,
						tokens: { output: 30 },
					}),
					pricedRow({
						model: "newcomer",
						timestamp: at(2026, 9, 17),
						notionalCost: 9,
					}),
				]),
				WINDOW,
				NOW(),
				null,
			);
			expect(previousByModel).toEqual([
				{
					provider: "anthropic",
					model: "retired",
					notionalCost: 5,
					tokens: 100,
					responses: 2,
				},
			]);
			// The newcomer is in the window itself, not in what it is compared with.
			expect(seriesOf(days.at(-3)).map((s) => s.model)).toEqual(["newcomer"]);
		});

		it("keeps the same model under two providers apart", () => {
			const { previousByModel } = aggregateWindow(
				tabulate([
					pricedRow({
						provider: "anthropic",
						model: "shared",
						timestamp: at(2026, 9, 12),
						notionalCost: 1,
					}),
					pricedRow({
						provider: "bedrock",
						model: "shared",
						timestamp: at(2026, 9, 12),
						notionalCost: 4,
					}),
				]),
				WINDOW,
				NOW(),
				null,
			);
			expect(
				previousByModel.map((m) => [m.provider, m.notionalCost]).sort(),
			).toEqual([
				["anthropic", 1],
				["bedrock", 4],
			]);
		});

		it("follows a custom range: the same number of days before its first, whatever today is", () => {
			const row = (day: number, model: string, cost: number) =>
				pricedRow({ model, timestamp: at(2026, 9, day), notionalCost: cost });
			// Range 2026-09-10..2026-09-14 (5 days), so the previous is 2026-09-05..2026-09-09.
			const range = { from: "2026-09-10", to: "2026-09-14" };
			const { dayCount, end } = windowSpan(range, NOW());
			expect(dayCount).toBe(5);
			const { previousByModel } = aggregateWindow(
				tabulate([
					row(4, "before-both", 100),
					row(5, "a", 1),
					row(9, "a", 2),
					row(9, "b", 4),
					row(10, "a", 50),
					row(14, "b", 50),
					row(15, "after", 100),
					// Today's window would have these as its own; they are not in this range's.
					row(19, "a", 100),
				]),
				dayCount,
				end,
				null,
			);
			expect(byName(previousByModel)).toEqual({
				"anthropic/a": expect.objectContaining({
					notionalCost: 3,
					responses: 2,
				}),
				"anthropic/b": expect.objectContaining({
					notionalCost: 4,
					responses: 1,
				}),
			});
		});

		it.each([
			{
				name: "US spring forward",
				year: 2026,
				month: 3,
				day: 8,
				// Window 9th-11th; previous 6th-8th, the 8th being 23 hours long.
				now: at(2026, 3, 11, 15),
			},
			{
				name: "US fall back",
				year: 2026,
				month: 11,
				day: 1,
				// Window 2nd-4th; previous Oct 30th-Nov 1st, the 1st being 25 hours long.
				now: at(2026, 11, 4, 15),
			},
		])(
			"counts the whole of the change day in the previous window across the $name",
			({ year, month, day, now: at4 }) => {
				const row = (d: number, h: number, m: number, cost: number) =>
					pricedRow({
						timestamp: at(year, month, d, h, m),
						notionalCost: cost,
						tokens: { input: cost },
					});
				const { previousByModel, previous } = aggregateWindow(
					tabulate([
						// The evening before the previous window, and the first minutes of the window.
						row(day - 3, 23, 30, 1000),
						row(day - 2, 0, 30, 1),
						row(day, 0, 30, 10),
						row(day, 23, 30, 100),
						row(day + 1, 0, 10, 10_000),
					]),
					3,
					at4,
					null,
				);
				expect(previousByModel).toEqual([
					{
						provider: "anthropic",
						model: "claude-sonnet-4-5",
						notionalCost: 111,
						tokens: 111,
						responses: 3,
					},
				]);
				expect(previous.responses).toBe(3);
			},
		);

		it("would fail if faked: the same current days with different previous rows give different per-model figures", () => {
			const current = pricedRow({
				timestamp: at(2026, 9, 18),
				notionalCost: 5,
			});
			const earlier = (cost: number) =>
				pricedRow({ timestamp: at(2026, 9, 12), notionalCost: cost });
			const a = aggregateWindow(
				tabulate([earlier(1), current]),
				WINDOW,
				NOW(),
				null,
			);
			const b = aggregateWindow(
				tabulate([earlier(20), current]),
				WINDOW,
				NOW(),
				null,
			);
			expect(a.days).toEqual(b.days);
			expect(a.previousByModel[0]?.notionalCost).toBe(1);
			expect(b.previousByModel[0]?.notionalCost).toBe(20);
		});
	});
});

describe("tabulate", () => {
	it("a table already made is read as it is by every aggregate, giving what the rows give", () => {
		const rows = [
			pricedRow({ timestamp: at(2026, 9, 18), notionalCost: 1 }),
			pricedRow({
				timestamp: at(2026, 9, 19),
				source: "claude",
				notionalCost: 2,
			}),
		];
		const table = tabulate(rows);
		expect(aggregateDaily(table, 3, now())).toEqual(
			aggregateDaily(rows, 3, now()),
		);
		expect(aggregateTokenMix(table, 3, now())).toEqual(
			aggregateTokenMix(rows, 3, now()),
		);
		expect(aggregateSkills(table, 3, now())).toEqual(
			aggregateSkills(rows, 3, now()),
		);
		expect(aggregateLatency(table, 3, now())).toEqual(
			aggregateLatency(rows, 3, now()),
		);
		expect(aggregateProjects(table, 3, now())).toEqual(
			aggregateProjects(rows, 3, now()),
		);
		expect(aggregateSessions(table, 3, now())).toEqual(
			aggregateSessions(rows, 3, now()),
		);
		expect(aggregateBreakdown(table, 3, now())).toEqual(
			aggregateBreakdown(rows, 3, now()),
		);
	});
});

// myusage-gow.83: Today is part of a day, so it is compared with part of yesterday.
describe("aggregateWindow: the previous period of Today", () => {
	const row = (
		month: number,
		day: number,
		hour: number,
		minute: number,
		cost: number,
		model = "claude-sonnet-4-5",
	) =>
		pricedRow({
			model,
			timestamp: at(2026, month, day, hour, minute),
			notionalCost: cost,
			tokens: { input: cost * 10 },
		});

	/** Today at 09:00 on 4 March: yesterday's 08:00 and 15:00 responses, and today's 08:30 one. */
	const march = () =>
		tabulate([row(3, 3, 8, 0, 2), row(3, 3, 15, 0, 18), row(3, 4, 8, 30, 3)]);
	const NINE = () => at(2026, 3, 4, 9, 0);

	it("counts yesterday's responses up to the same clock time, and not the rest of the day", () => {
		const got = aggregateWindow(
			march(),
			1,
			NINE(),
			null,
			previousPeriodStop("today", NINE()),
		);
		expect(got.days.map((d) => d.notionalCost)).toEqual([3]);
		expect(got.previous).toEqual({ notionalCost: 2, tokens: 20, responses: 1 });
	});

	it("would fail if faked: counting all of yesterday gives 20, so the change is a fall of 85%, not a rise of 50%", () => {
		const cut = aggregateWindow(
			march(),
			1,
			NINE(),
			null,
			previousPeriodStop("today", NINE()),
		);
		const whole = aggregateWindow(march(), 1, NINE(), null);
		expect(whole.previous.notionalCost).toBe(20);
		const today = cut.days[0]?.notionalCost as number;
		expect(
			((today - cut.previous.notionalCost) / cut.previous.notionalCost) * 100,
		).toBe(50);
		expect(
			((today - whole.previous.notionalCost) / whole.previous.notionalCost) *
				100,
		).toBe(-85);
	});

	it("counts a response made at the very moment of the cut, and not one a millisecond after", () => {
		const stop = previousPeriodStop("today", NINE());
		const at9 = pricedRow({
			timestamp: at(2026, 3, 3, 9, 0),
			notionalCost: 1,
		});
		const after = pricedRow({
			timestamp: new Date(at(2026, 3, 3, 9, 0).getTime() + 1),
			notionalCost: 100,
		});
		const { previous } = aggregateWindow(
			tabulate([at9, after]),
			1,
			NINE(),
			null,
			stop,
		);
		expect(previous.notionalCost).toBe(1);
	});

	it("follows the same cut per model", () => {
		const table = tabulate([
			row(3, 3, 8, 0, 2, "claude-sonnet-4-5"),
			row(3, 3, 15, 0, 18, "claude-sonnet-4-5"),
			row(3, 3, 7, 0, 5, "claude-opus-4-5"),
			row(3, 3, 22, 0, 40, "claude-haiku-4-5"),
		]);
		const { previous, previousByModel } = aggregateWindow(
			table,
			1,
			NINE(),
			null,
			previousPeriodStop("today", NINE()),
		);
		expect(
			previousByModel.map((m) => [m.model, m.notionalCost, m.responses]),
		).toEqual([
			["claude-sonnet-4-5", 2, 1],
			["claude-opus-4-5", 5, 1],
		]);
		expect(previous).toEqual({ notionalCost: 7, tokens: 70, responses: 2 });
	});

	it("with a source, cuts that source's rows the same way", () => {
		const table = tabulate([
			pricedRow({
				source: "claude",
				timestamp: at(2026, 3, 3, 8),
				notionalCost: 1,
			}),
			pricedRow({
				source: "claude",
				timestamp: at(2026, 3, 3, 15),
				notionalCost: 10,
			}),
			pricedRow({
				source: "codex",
				timestamp: at(2026, 3, 3, 8),
				notionalCost: 100,
			}),
		]);
		const { previous } = aggregateWindow(
			table,
			1,
			NINE(),
			"claude",
			previousPeriodStop("today", NINE()),
		);
		expect(previous.notionalCost).toBe(1);
	});

	it.each([
		{
			name: "spring forward, 8 March (the day before is 23 hours long)",
			now: () => at(2026, 3, 9, 9, 0),
			day: [2026, 3, 8],
		},
		{
			name: "on the spring-forward day itself",
			now: () => at(2026, 3, 8, 9, 0),
			day: [2026, 3, 7],
		},
		{
			name: "fall back, 1 November (the day before is 25 hours long)",
			now: () => at(2026, 11, 2, 9, 0),
			day: [2026, 11, 1],
		},
		{
			name: "on the fall-back day itself",
			now: () => at(2026, 11, 1, 9, 0),
			day: [2026, 10, 31],
		},
	])(
		"keeps the local clock time across daylight saving: $name",
		({ now, day }) => {
			const [y, m, d] = day as [number, number, number];
			const { previous } = aggregateWindow(
				tabulate([
					pricedRow({ timestamp: at(y, m, d, 8, 59), notionalCost: 1 }),
					pricedRow({ timestamp: at(y, m, d, 9, 1), notionalCost: 100 }),
				]),
				1,
				now(),
				null,
				previousPeriodStop("today", now()),
			);
			expect(previous).toMatchObject({ notionalCost: 1, responses: 1 });
		},
	);

	it("leaves the other windows alone: with no cut, the whole previous period counts, as before", () => {
		const rows = [
			row(3, 3, 8, 0, 2),
			row(3, 3, 15, 0, 18),
			row(3, 4, 8, 30, 3),
		];
		const now = at(2026, 3, 4, 9, 0);
		for (const window of ["7d", "30d", "90d", "mtd", "last-month"] as const) {
			const { dayCount, end } = windowSpan(window, now);
			const stop = previousPeriodStop(window, now);
			expect(stop, window).toBeUndefined();
			expect(
				aggregateWindow(tabulate(rows), dayCount, end, null, stop).previous,
				window,
			).toEqual(aggregateWindow(tabulate(rows), dayCount, end, null).previous);
		}
		// 7d on the 4th: the previous seven days are 25 Feb - 3 Mar, so all of the 3rd counts.
		expect(
			aggregateWindow(tabulate(rows), 7, now, null).previous.notionalCost,
		).toBe(20);
	});
});
