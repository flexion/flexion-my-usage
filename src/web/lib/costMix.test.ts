import { describe, expect, it } from "vitest";
import { aggregateWindow, tabulate } from "../../aggregate";
import { price } from "../../pricing";
import {
	fakeFetch,
	LITELLM_FIXTURE,
	useTempCacheDirs as tempCacheDirs,
	usageRow,
} from "../../pricing.fixtures";
import type { PricedTokens, RateCard } from "../../usage-payload";
import { costMixOf } from "./costMix";
import { modelKey } from "./modelStacks";

// Rates are USD per million tokens, so a bucket of a million tokens costs its rate in dollars.
const M = 1_000_000;

const newCacheDir = tempCacheDirs();

function card(
	model: string,
	rates: Partial<NonNullable<RateCard["rates"]>> | null,
	provider = "p",
): RateCard {
	return {
		provider,
		model,
		rates: rates && {
			input: 0,
			output: 0,
			cacheRead: null,
			cacheWrite: null,
			reasoning: null,
			...rates,
		},
		tableKey: model,
		listPrice: false,
		overridden: false,
	};
}

function priced(
	model: string,
	buckets: Partial<Omit<PricedTokens, "provider" | "model">>,
	provider = "p",
): PricedTokens {
	return {
		provider,
		model,
		input: 0,
		output: 0,
		reasoning: 0,
		cacheRead: 0,
		cacheWrite: 0,
		...buckets,
	};
}

const key = (model: string) => ({ key: `p/${model}` });

const costOf = (mix: ReturnType<typeof costMixOf>, part: string) =>
	mix?.parts.find((p) => p.key === part)?.cost;

describe("costMixOf", () => {
	it("each part is that bucket's priced tokens times the model's rate for it", () => {
		const mix = costMixOf(
			[key("m")],
			[
				priced("m", {
					input: 2 * M,
					output: 3 * M,
					cacheRead: 5 * M,
					cacheWrite: M / 2,
					reasoning: M,
				}),
			],
			[
				card("m", {
					input: 3,
					output: 15,
					cacheRead: 0.3,
					cacheWrite: 3.75,
					reasoning: 20,
				}),
			],
		);
		expect(costOf(mix, "input")).toBeCloseTo(6, 9);
		expect(costOf(mix, "output")).toBeCloseTo(45, 9);
		expect(costOf(mix, "cacheRead")).toBeCloseTo(1.5, 9);
		expect(costOf(mix, "cacheWrite")).toBeCloseTo(1.875, 9);
		expect(costOf(mix, "reasoning")).toBeCloseTo(20, 9);
		expect(mix?.total).toBeCloseTo(74.375, 9);
	});

	it("bills reasoning at its own rate when the model has one, and at the output rate when it has not", () => {
		const own = costMixOf(
			[key("m")],
			[priced("m", { reasoning: M })],
			[card("m", { output: 10, reasoning: 40 })],
		);
		const asOutput = costMixOf(
			[key("m")],
			[priced("m", { reasoning: M })],
			[card("m", { output: 10, reasoning: null })],
		);
		expect(costOf(own, "reasoning")).toBeCloseTo(40, 9);
		expect(costOf(asOutput, "reasoning")).toBeCloseTo(10, 9);
		// A reasoning rate of zero is a rate, not a missing one.
		const free = costMixOf(
			[key("m")],
			[priced("m", { reasoning: M, output: M })],
			[card("m", { output: 10, reasoning: 0 })],
		);
		expect(costOf(free, "reasoning")).toBeUndefined();
		expect(costOf(free, "output")).toBeCloseTo(10, 9);
	});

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

	it("a family is its versions summed, each at its own rates", () => {
		const cards = [
			card("a", { input: 1, output: 10 }),
			card("b", { input: 4, output: 20 }),
		];
		const tokens = [
			priced("a", { input: M, output: M }),
			priced("b", { input: M, output: M }),
		];
		const family = costMixOf([key("a"), key("b")], tokens, cards);
		expect(costOf(family, "input")).toBeCloseTo(5, 9);
		expect(costOf(family, "output")).toBeCloseTo(30, 9);
		const a = costMixOf([key("a")], tokens, cards);
		const b = costMixOf([key("b")], tokens, cards);
		expect(family?.total).toBeCloseTo((a?.total ?? 0) + (b?.total ?? 0), 9);
		// 5 / 35 = 14.3%, 30 / 35 = 85.7%: not the versions' own mixes averaged.
		expect(family?.parts.map((p) => [p.key, p.percent])).toEqual([
			["output", 85.7],
			["input", 14.3],
		]);
	});

	it("a model with no cost gives no parts: nothing priced, no rates, no rate card, or only free rates", () => {
		expect(
			costMixOf([key("m")], [priced("m", {})], [card("m", { input: 3 })]),
		).toBeNull();
		// An unpriced model, as the route sends it: all-zero priced tokens and no rates.
		expect(
			costMixOf([key("m")], [priced("m", {})], [card("m", null)]),
		).toBeNull();
		expect(costMixOf([key("m")], [priced("m", { input: M })], [])).toBeNull();
		expect(costMixOf([key("m")], [], [card("m", { input: 3 })])).toBeNull();
		expect(
			costMixOf(
				[key("m")],
				[priced("m", { input: M })],
				[card("m", { input: 0 })],
			),
		).toBeNull();
		expect(costMixOf([], [], [])).toBeNull();
	});

	it("a family counts the versions that have a cost and passes over the one that has none", () => {
		const mix = costMixOf(
			[key("a"), key("b")],
			[priced("a", { input: M }), priced("b", { input: M })],
			[card("a", { input: 2 }), card("b", null)],
		);
		expect(mix?.total).toBeCloseTo(2, 9);
		expect(mix?.parts.map((p) => p.key)).toEqual(["input"]);
	});

	it("tells one model under two providers apart", () => {
		const mix = costMixOf(
			[{ key: "q/m" }],
			[priced("m", { input: M }, "p"), priced("m", { output: M }, "q")],
			[
				card("m", { input: 1, output: 1 }, "p"),
				card("m", { input: 7, output: 9 }, "q"),
			],
		);
		expect(mix?.parts.map((p) => [p.key, p.cost])).toEqual([["output", 9]]);
	});

	it("leaves out a part with no cost: no tokens, or a free rate", () => {
		const mix = costMixOf(
			[key("m")],
			[priced("m", { input: M, output: M, cacheRead: 0, cacheWrite: M })],
			[card("m", { input: 1, output: 3, cacheRead: 0.5, cacheWrite: 0 })],
		);
		expect(mix?.parts.map((p) => p.key)).toEqual(["output", "input"]);
	});

	it("lists the parts largest first, ties by name, their percents adding up to exactly 100", () => {
		const mix = costMixOf(
			[key("m")],
			[priced("m", { input: M, output: M, cacheRead: M })],
			[card("m", { input: 1, output: 1, cacheRead: 1 })],
		);
		// A third each: 33.4, 33.3, 33.3, and never 99.9.
		const percents = mix?.parts.map((p) => p.percent) ?? [];
		expect(percents.reduce((acc, p) => acc + p, 0)).toBeCloseTo(100, 9);
		expect(mix?.parts.map((p) => p.key)).toEqual([
			"cacheRead",
			"input",
			"output",
		]);
	});

	it("words its text alternative largest first, each part's percent to a tenth", () => {
		const mix = costMixOf(
			[key("m")],
			[
				priced("m", {
					input: 100_000,
					output: 330_000,
					cacheRead: 1_580_000,
					cacheWrite: 412_000,
				}),
			],
			[card("m", { input: 10, output: 10, cacheRead: 1, cacheWrite: 10 })],
		);
		// input 1.0, output 3.3, cache read 1.58, cache write 4.12 -> 10.0 in all.
		expect(mix?.summary).toBe(
			"Cost by token type: cache write 41.2%, output 33.0%, cache read 15.8%, input 10.0%",
		);
	});

	// A split by token counts, or by fixed rate ratios, cannot pass this: A and B have the same
	// tokens, and only their own rates tell their mixes apart.
	it("would fail if faked: the same tokens at different rates give different mixes", () => {
		const tokens = [
			priced("a", { cacheRead: M, output: 100_000 }),
			priced("b", { cacheRead: M, output: 100_000 }),
		];
		const cards = [
			card("a", { cacheRead: 0.3, output: 15 }),
			card("b", { cacheRead: 0.125, output: 10 }),
		];
		const a = costMixOf([key("a")], tokens, cards);
		const b = costMixOf([key("b")], tokens, cards);
		expect(a?.parts.map((p) => [p.key, p.percent])).toEqual([
			["output", 83.3],
			["cacheRead", 16.7],
		]);
		expect(b?.parts.map((p) => [p.key, p.percent])).toEqual([
			["output", 88.9],
			["cacheRead", 11.1],
		]);
		// By token counts, cache read would be 90.9% for both.
		expect(a?.summary).toBe(
			"Cost by token type: output 83.3%, cache read 16.7%",
		);
		expect(b?.summary).toBe(
			"Cost by token type: output 88.9%, cache read 11.1%",
		);
	});
});
