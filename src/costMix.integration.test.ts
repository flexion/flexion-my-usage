import { describe, expect, it } from "vitest";
import { aggregateWindow, tabulate } from "./aggregate.js";
import {
	fakeFetch,
	LITELLM_FIXTURE,
	useTempCacheDirs as tempCacheDirs,
	usageRow,
} from "./pricing.fixtures.js";
import { price } from "./pricing.js";
import { costMixOf } from "./web/lib/costMix.js";
import { modelKey } from "./web/lib/modelStacks.js";

// Lives here, not beside costMix.ts: it needs the Node-only pricing step, and the page's own
// tsconfig must not pull that in (src/web/tsconfig.json).
const newCacheDir = tempCacheDirs();

describe("costMixOf against the real pricing step", () => {
	// The real pricing step and the real aggregation, nothing copied from either: what the page
	// would draw must add up to what the rows were priced at.
	it("adds up to the model's notional cost, as the pricing step really priced its rows", async () => {
		const models = [
			// No reasoning rate in the table: reasoning is billed at the output rate.
			{ provider: "anthropic", model: "claude-sonnet-4-5" },
			// A reasoning rate of its own, twice its output rate.
			{ provider: "google", model: "gemini-robotics-er-2-preview" },
		];
		const rows = models.flatMap(({ provider, model }, m) =>
			[1, 2, 3].map((n) =>
				usageRow({
					provider,
					model,
					messageId: `${model}-${n}`,
					timestamp: new Date("2026-09-01T12:00:00Z"),
					tokens: {
						input: 123_457 * n + m,
						output: 98_765 * n,
						reasoning: 4_321 * n,
						cacheRead: 7_654_321 * n,
						// The Gemini entry has no cache-write rate: a bucket it used would leave the row unpriced.
						cacheWrite: m === 0 ? 234_567 * n : 0,
					},
				}),
			),
		);
		// A model the table has no rates for is left unpriced and adds nothing to any bucket.
		rows.push(
			usageRow({
				provider: "anthropic",
				model: "no-such-model",
				messageId: "unknown",
				tokens: { input: 5_000_000 },
			}),
		);
		const priced = await price(rows, {
			cacheDir: await newCacheDir(),
			fetch: fakeFetch(LITELLM_FIXTURE),
			warn: () => {},
		});
		const { pricedTokens, rates } = aggregateWindow(
			tabulate(priced),
			7,
			new Date("2026-09-02T12:00:00Z"),
			null,
		);
		for (const { provider, model } of models) {
			const key = modelKey({ provider, model });
			const spent = priced
				.filter((r) => r.provider === provider && r.model === model)
				.reduce((acc, r) => acc + r.notionalCost, 0);
			const mix = costMixOf([{ key }], pricedTokens, rates);
			expect(spent).toBeGreaterThan(0);
			expect(mix?.total).toBeCloseTo(spent, 9);
			// Reasoning is a part of its own, at whichever rate the model has for it.
			expect(mix?.parts.map((p) => p.key)).toContain("reasoning");
		}
		const own = rates.find((c) => c.model === "gemini-robotics-er-2-preview");
		expect(own?.rates?.reasoning).toBe(10);
		const unknown = costMixOf(
			[{ key: modelKey({ provider: "anthropic", model: "no-such-model" }) }],
			pricedTokens,
			rates,
		);
		expect(unknown).toBeNull();
	});

	it("adds up to the notional cost for a model with both kinds of cache write, the cache write part being 5.10 USD for 1,000,000 tokens of which 600,000 are 1-hour", async () => {
		const table = {
			"claude-sonnet-4-5": {
				...(LITELLM_FIXTURE["claude-sonnet-4-5"] as Record<string, unknown>),
				cache_creation_input_token_cost_above_1hr: 6e-6,
			},
		};
		const priced = await price(
			[
				usageRow({
					messageId: "both",
					timestamp: new Date("2026-09-01T12:00:00Z"),
					tokens: { cacheWrite: 1_000_000, cacheWrite1h: 600_000 },
				}),
			],
			{
				cacheDir: await newCacheDir(),
				fetch: fakeFetch(table),
				warn: () => {},
			},
		);
		const { pricedTokens, rates } = aggregateWindow(
			tabulate(priced),
			7,
			new Date("2026-09-02T12:00:00Z"),
			null,
		);
		const mix = costMixOf(
			[
				{
					key: modelKey({ provider: "anthropic", model: "claude-sonnet-4-5" }),
				},
			],
			pricedTokens,
			rates,
		);
		expect(priced[0]?.notionalCost).toBeCloseTo(5.1, 9);
		expect(mix?.total).toBeCloseTo(priced[0]?.notionalCost as number, 9);
		expect(mix?.parts.find((p) => p.key === "cacheWrite")?.cost).toBeCloseTo(
			5.1,
			9,
		);
	});

	it("adds up to the notional cost for a model with responses on both sides of its long-context threshold", async () => {
		const table = {
			"claude-sonnet-4-5": {
				...(LITELLM_FIXTURE["claude-sonnet-4-5"] as Record<string, unknown>),
				input_cost_per_token_above_200k_tokens: 6e-6,
				output_cost_per_token_above_200k_tokens: 22.5e-6,
				cache_read_input_token_cost_above_200k_tokens: 6e-7,
			},
		};
		const priced = await price(
			[
				usageRow({
					messageId: "short",
					timestamp: new Date("2026-09-01T12:00:00Z"),
					tokens: { input: 150_000, output: 100_000, cacheWrite: 10_000 },
				}),
				usageRow({
					messageId: "long",
					timestamp: new Date("2026-09-01T13:00:00Z"),
					tokens: { input: 10_000, cacheRead: 250_000, output: 1_000 },
				}),
			],
			{
				cacheDir: await newCacheDir(),
				fetch: fakeFetch(table),
				warn: () => {},
			},
		);
		expect(priced.map((p) => p.notionalCost)).toEqual([
			expect.closeTo(0.45 + 1.5 + 0.0375, 9),
			expect.closeTo(0.06 + 0.15 + 0.0225, 9),
		]);
		const { pricedTokens, rates } = aggregateWindow(
			tabulate(priced),
			7,
			new Date("2026-09-02T12:00:00Z"),
			null,
		);
		const mix = costMixOf(
			[
				{
					key: modelKey({ provider: "anthropic", model: "claude-sonnet-4-5" }),
				},
			],
			pricedTokens,
			rates,
		);
		const total = priced.reduce((sum, p) => sum + p.notionalCost, 0);
		expect(mix?.total).toBeCloseTo(total, 9);
		expect(mix?.parts.find((p) => p.key === "cacheRead")?.cost).toBeCloseTo(
			0.15,
			9,
		);
	});
});
