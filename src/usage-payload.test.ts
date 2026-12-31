import { describe, expect, it } from "vitest";
import {
	cacheBehavior,
	type DayBucket,
	efficiencyOf,
	latencyBucketIndex,
	periodTotals,
	skillCoverage,
	type TokenMix,
	type UsagePayload,
	usagePayloadJson,
} from "./usage-payload.js";
import { cacheLatency } from "./web/lib/latency.fixtures.js";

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
							responses: 2,
						},
					},
					bySource: {
						opencode: { notionalCost: 1.25, tokens: 1000, responses: 2 },
					},
					notionalCost: 1.25,
					tokens: 1000,
					responses: 2,
					tokenBuckets: {
						input: 600,
						output: 300,
						reasoning: 100,
						cacheRead: 0,
						cacheWrite: 0,
					},
				},
			],
			toolDays: [
				{
					day: "2026-09-23",
					toolReportingResponses: 2,
					toolUsingResponses: 1,
				},
			],
			previous: { notionalCost: 0.5, tokens: 400, responses: 1 },
			previousByModel: [
				{
					provider: "anthropic",
					model: "claude-sonnet-4-5",
					notionalCost: 0.5,
					tokens: 400,
					responses: 1,
				},
			],
			rates: [],
			pricedTokens: [
				{
					provider: "anthropic",
					model: "claude-sonnet-4-5",
					input: 600,
					output: 300,
					reasoning: 100,
					cacheRead: 0,
					cacheWrite: 0,
				},
			],
			efficiency: {
				responses: 2,
				input: 600,
				output: 300,
				reasoning: 100,
				reasoningReportedOutput: 300,
				reasoningReportedResponses: 2,
				cacheRead: 0,
				cacheWrite: 0,
				toolReportingResponses: 0,
				toolUsingResponses: 0,
				toolCalls: [],
			},
			skills: {
				reportingResponses: 2,
				bySkill: [
					{ skill: "pdf", invocations: 1, responses: 1, notionalCost: 0.5 },
				],
			},
			latency: {
				sources: [
					{ source: "claude", responses: 2, timed: 2 },
					{ source: "other", responses: 1, timed: 0 },
				],
				byModel: [
					{
						provider: "anthropic",
						model: "m",
						responses: 2,
						p50: 1_500,
						p95: 1_950,
						p99: 1_990,
					},
				],
				overall: { responses: 2, p50: 1_500, p95: 1_950, p99: 1_990 },
				buckets: [0, 2, 0, 0, 0, 0, 0],
				byCacheBehavior: cacheLatency({
					hit: { responses: 2, p50: 1_500, p95: 1_950, p99: 1_990 },
				}),
			},
			projects: [
				{ project: "/work/a", responses: 2, tokens: 30, notionalCost: 0.5 },
			],
			sessions: [
				{
					sessionId: "ses_1",
					source: "claude",
					project: "/work/a",
					start: "2026-09-23T14:00:00.000Z",
					end: "2026-09-23T15:30:00.000Z",
					responses: 2,
					tokens: 30,
					notionalCost: 0.5,
					models: [
						{
							provider: "anthropic",
							model: "m",
							responses: 2,
							tokens: 30,
							unpricedTokens: 0,
							notionalCost: 0.5,
						},
					],
				},
			],
			sessionCount: 1,
			breakdown: [
				{
					day: "2026-09-23",
					source: "claude",
					provider: "anthropic",
					model: "claude-sonnet-4-5",
					responses: 2,
					input: 10,
					output: 20,
					cacheRead: 30,
					cacheWrite: 40,
					reasoning: 50,
					notionalCost: 1.25,
					unpricedTokens: 0,
				},
			],
			sources: ["opencode"],
			planMonthlyPrice: 20,
			skipped: { skipped: 1, total: 3 },
			oldestDays: { claude: "2026-09-01", opencode: "2026-08-15" },
			timeZone: "Europe/Berlin",
			reading: {
				newest: { opencode: "2026-09-23T14:00:00.000Z" },
				skipped: 1,
				total: 3,
			},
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
		reasoningReportedResponses: 0,
		cacheRead: 0,
		cacheWrite: 0,
		toolReportingResponses: 0,
		toolUsingResponses: 0,
		toolCalls: [],
		...over,
	});

	it("is null for a window with no responses, never a row of zeros", () => {
		expect(efficiencyOf(mix({ responses: 0 }))).toBeNull();
	});

	describe("tool use", () => {
		it("tool-use rate is the share of the tool-recording responses that called a tool", () => {
			const figures = efficiencyOf(
				mix({
					responses: 4,
					toolReportingResponses: 4,
					toolUsingResponses: 1,
					toolCalls: [{ tool: "Read", calls: 3 }],
				}),
			);
			expect(figures?.toolUseRate).toBe(0.25);
			expect(figures?.toolsReported).toBe(true);
			expect(figures?.toolsPartial).toBe(false);
			expect(figures?.topTools).toEqual([{ tool: "Read", calls: 3 }]);
		});

		it("is a real zero when a source that records tools answered with none", () => {
			const figures = efficiencyOf(
				mix({ responses: 2, toolReportingResponses: 2 }),
			);
			expect(figures?.toolUseRate).toBe(0);
			expect(figures?.toolsReported).toBe(true);
			expect(figures?.topTools).toEqual([]);
		});

		it("is null, and flagged not read, when no source in the window has its tool calls read", () => {
			const figures = efficiencyOf(mix({ responses: 3 }));
			expect(figures?.toolUseRate).toBeNull();
			expect(figures?.toolsReported).toBe(false);
			expect(figures?.toolsPartial).toBe(true);
			expect(figures?.topTools).toEqual([]);
		});

		it("in a mixed window, measures only the recording sources and is marked partial", () => {
			const figures = efficiencyOf(
				mix({
					responses: 5,
					toolReportingResponses: 2,
					toolUsingResponses: 1,
				}),
			);
			expect(figures?.toolUseRate).toBe(0.5);
			expect(figures?.toolsPartial).toBe(true);
		});

		it("lists the top five tools, most calls first", () => {
			const toolCalls = ["a", "b", "c", "d", "e", "f", "g"].map((tool, i) => ({
				tool,
				calls: 10 - i,
			}));
			const figures = efficiencyOf(
				mix({ toolReportingResponses: 1, toolUsingResponses: 1, toolCalls }),
			);
			expect(figures?.topTools).toEqual(toolCalls.slice(0, 5));
		});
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
			mix({
				output: 75,
				reasoning: 25,
				reasoningReportedOutput: 75,
				reasoningReportedResponses: 1,
			}),
		);
		expect(figures?.reasoningShare).toBe(0.25);
		expect(figures?.reasoningReported).toBe(true);
		expect(figures?.reasoningPartial).toBe(false);
	});

	it("reasoning share is a real zero when a reporting source answered with no reasoning", () => {
		const real = efficiencyOf(
			mix({
				output: 10,
				reasoningReportedOutput: 10,
				reasoningReportedResponses: 1,
			}),
		);
		expect(real?.reasoningShare).toBe(0);
		expect(real?.reasoningReported).toBe(true);
	});

	it("a reporting source whose output-side tokens are all reasoning is a 100% share", () => {
		const figures = efficiencyOf(
			mix({ reasoning: 40, reasoningReportedResponses: 1 }),
		);
		expect(figures?.reasoningShare).toBe(1);
		expect(figures?.reasoningReported).toBe(true);
	});

	it("a reporting source with no output-side tokens has no share but still reported", () => {
		// An opencode window of input-only responses: the source does report reasoning, so the page
		// must not say it is unavailable.
		const figures = efficiencyOf(
			mix({ input: 10, reasoningReportedResponses: 1 }),
		);
		expect(figures?.reasoningShare).toBeNull();
		expect(figures?.reasoningReported).toBe(true);
		expect(figures?.reasoningPartial).toBe(false);
	});

	it("a reporting source with only input-only responses beside output from a non-reporting source has no share but output to show", () => {
		const figures = efficiencyOf(
			mix({
				responses: 2,
				input: 17,
				output: 8_000,
				reasoningReportedOutput: 0,
				reasoningReportedResponses: 1,
			}),
		);
		expect(figures?.reasoningShare).toBeNull();
		expect(figures?.reasoningReported).toBe(true);
		expect(figures?.reasoningPartial).toBe(true);
		expect(figures?.avgOutputPerResponse).toBe(4_000);
	});

	it("reasoning share is null, and flagged not reported, when every response came from a source with no reasoning split", () => {
		const figures = efficiencyOf(
			mix({ output: 5_000, reasoningReportedOutput: 0 }),
		);
		expect(figures?.reasoningShare).toBeNull();
		expect(figures?.reasoningReported).toBe(false);
		expect(figures?.reasoningPartial).toBe(true);
		// The other figures are unaffected.
		expect(figures?.avgOutputPerResponse).toBe(5_000);
	});

	it("in a mixed window, reasoning share covers only the output of sources that report it, and is marked partial", () => {
		// 1,000 reasoning against 1,000 reported output; the 9,000 unreported output is left out of
		// the share rather than diluting it to 10%.
		const figures = efficiencyOf(
			mix({
				responses: 2,
				output: 10_000,
				reasoning: 1_000,
				reasoningReportedOutput: 1_000,
				reasoningReportedResponses: 1,
			}),
		);
		expect(figures?.reasoningShare).toBe(0.5);
		expect(figures?.reasoningReported).toBe(true);
		expect(figures?.reasoningPartial).toBe(true);
		expect(figures?.avgOutputPerResponse).toBe(5_500);
	});
});

describe("skillCoverage", () => {
	const skill = (responses: number) => ({
		skill: "s",
		invocations: 1,
		responses,
		notionalCost: 0,
	});

	it("is the share of the recording sources' responses that ran inside a skill", () => {
		expect(
			skillCoverage({ reportingResponses: 10, bySkill: [skill(2), skill(3)] }),
		).toBe(0.5);
	});

	it("is 0 when responses were recorded but none ran inside a skill", () => {
		expect(skillCoverage({ reportingResponses: 4, bySkill: [] })).toBe(0);
	});

	it("is null when no source recorded skills, so there is nothing to divide by", () => {
		expect(skillCoverage({ reportingResponses: 0, bySkill: [] })).toBeNull();
	});
});

describe("latencyBucketIndex", () => {
	it("puts a response on an edge in the higher bucket", () => {
		expect(
			[1_999, 2_000, 4_999, 5_000, 79_999, 80_000].map(latencyBucketIndex),
		).toEqual([0, 1, 1, 2, 5, 6]);
	});

	it("puts the quickest response in the first bucket and a very slow one in the last", () => {
		expect([0, 600_000].map(latencyBucketIndex)).toEqual([0, 6]);
	});

	it("puts a response just under and just on the 10, 20 and 40 s edges in the buckets either side", () => {
		expect(
			[9_999, 10_000, 19_999, 20_000, 39_999, 40_000].map(latencyBucketIndex),
		).toEqual([2, 3, 3, 4, 4, 5]);
	});
});

describe("cacheBehavior", () => {
	it("classes a response that read no cache and wrote none as no cache", () => {
		expect(cacheBehavior(0, 0)).toBe("none");
	});

	it("classes a response that only read the cache as a hit", () => {
		expect(cacheBehavior(1_000, 0)).toBe("hit");
	});

	it("classes a response with 10% of its cache tokens written as mixed: under 10% is a hit", () => {
		expect(cacheBehavior(900, 100)).toBe("mixed");
		expect(cacheBehavior(901, 99)).toBe("hit");
	});

	it("classes a response with 80% of its cache tokens written as mixed: over 80% is a miss", () => {
		expect(cacheBehavior(200, 800)).toBe("mixed");
		expect(cacheBehavior(199, 801)).toBe("miss");
	});

	it("classes a response that only wrote the cache as a miss", () => {
		expect(cacheBehavior(0, 500)).toBe("miss");
	});

	it("classes by the share of writes, not by their size: a few tokens act like a lot", () => {
		expect(cacheBehavior(1, 0)).toBe("hit");
		expect(cacheBehavior(0, 1)).toBe("miss");
		expect(cacheBehavior(1, 1)).toBe("mixed");
		expect(cacheBehavior(5_000_000, 400_000)).toBe("hit");
	});
});
