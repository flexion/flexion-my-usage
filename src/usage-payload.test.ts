import { describe, expect, it } from "vitest";
import {
	type DayBucket,
	efficiencyOf,
	periodTotals,
	type TokenMix,
	type UsagePayload,
	usagePayloadJson,
} from "./usage-payload.js";

describe("usagePayloadJson", () => {
	it("round-trips the payload through JSON unchanged", () => {
		const payload: UsagePayload = {
			days: [
				{
					day: "2026-09-23",
					byModel: {
						"anthropic\u0000claude-sonnet-4-5": {
							provider: "anthropic",
							model: "claude-sonnet-4-5",
							notionalCost: 1.25,
							tokens: 1000,
							unpricedTokens: 0,
						},
					},
					notionalCost: 1.25,
					tokens: 1000,
					responses: 2,
				},
			],
			previous: { notionalCost: 0.5, tokens: 400, responses: 1 },
			efficiency: {
				responses: 2,
				input: 600,
				output: 300,
				reasoning: 100,
				reasoningReportedOutput: 300,
				cacheRead: 0,
				cacheWrite: 0,
			},
			skipped: { skipped: 1, total: 3 },
		};
		expect(JSON.parse(usagePayloadJson(payload))).toEqual(payload);
	});
});

describe("periodTotals", () => {
	const day = (notionalCost: number, tokens: number, responses: number) =>
		({ day: "d", byModel: {}, notionalCost, tokens, responses }) as DayBucket;

	it("sums each day's cost, tokens and responses", () => {
		expect(periodTotals([day(1.5, 100, 2), day(0.25, 50, 1)])).toEqual({
			notionalCost: 1.75,
			tokens: 150,
			responses: 3,
		});
	});

	it("is all zeros for no days", () => {
		expect(periodTotals([])).toEqual({
			notionalCost: 0,
			tokens: 0,
			responses: 0,
		});
	});
});

describe("efficiencyOf", () => {
	const mix = (over: Partial<TokenMix>): TokenMix => ({
		responses: 1,
		input: 0,
		output: 0,
		reasoning: 0,
		reasoningReportedOutput: 0,
		cacheRead: 0,
		cacheWrite: 0,
		...over,
	});

	it("is null for a window with no responses, never a row of zeros", () => {
		expect(efficiencyOf(mix({ responses: 0 }))).toBeNull();
	});

	it("cache hit rate is cache reads over all input-side tokens: fresh input, cache reads and cache writes", () => {
		expect(
			efficiencyOf(mix({ input: 100, cacheRead: 600, cacheWrite: 300 }))
				?.cacheHitRate,
		).toBe(0.6);
	});

	it("cache hit rate is null, not zero, when there were no input-side tokens at all", () => {
		expect(efficiencyOf(mix({ output: 50 }))?.cacheHitRate).toBeNull();
	});

	it("averages input-side tokens and output-side tokens (output plus reasoning) per response", () => {
		const figures = efficiencyOf(
			mix({
				responses: 4,
				input: 100,
				cacheRead: 200,
				cacheWrite: 100,
				output: 60,
				reasoning: 20,
			}),
		);
		expect(figures?.avgInputPerResponse).toBe(100);
		expect(figures?.avgOutputPerResponse).toBe(20);
	});

	it("reasoning share is reasoning over output-side tokens", () => {
		const figures = efficiencyOf(
			mix({ output: 75, reasoning: 25, reasoningReportedOutput: 75 }),
		);
		expect(figures?.reasoningShare).toBe(0.25);
		expect(figures?.reasoningReported).toBe(true);
	});

	it("reasoning share is a real zero when a reporting source answered with no reasoning, null when it produced nothing", () => {
		const real = efficiencyOf(mix({ output: 10, reasoningReportedOutput: 10 }));
		expect(real?.reasoningShare).toBe(0);
		expect(real?.reasoningReported).toBe(true);
		expect(efficiencyOf(mix({ input: 10 }))?.reasoningShare).toBeNull();
	});

	it("reasoning share is null, and flagged not reported, when no output came from a source that splits reasoning out", () => {
		const figures = efficiencyOf(
			mix({ output: 5_000, reasoningReportedOutput: 0 }),
		);
		expect(figures?.reasoningShare).toBeNull();
		expect(figures?.reasoningReported).toBe(false);
		// The other figures are unaffected.
		expect(figures?.avgOutputPerResponse).toBe(5_000);
	});

	it("in a mixed window, reasoning share covers only the output of sources that report it", () => {
		// 1,000 reasoning against 1,000 reported output; the 9,000 unreported output is left out of
		// the share rather than diluting it to 10%.
		const figures = efficiencyOf(
			mix({
				output: 10_000,
				reasoning: 1_000,
				reasoningReportedOutput: 1_000,
			}),
		);
		expect(figures?.reasoningShare).toBe(0.5);
		expect(figures?.reasoningReported).toBe(true);
		expect(figures?.avgOutputPerResponse).toBe(11_000);
	});
});
