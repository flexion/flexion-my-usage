import { describe, expect, it } from "vitest";
import type { PricedTokens, RateCard } from "../../usage-payload";
import { COST_PARTS, costMixOf } from "./costMix";

// Rates are USD per million tokens, so a bucket of a million tokens costs its rate in dollars.
const M = 1_000_000;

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

	it("the parts add up to the cost the pricing step would give, to within a hundredth of a cent", () => {
		// The pricing step's own sum: every bucket times its rate, reasoning at the output rate.
		const tokens = {
			input: 123_457,
			output: 98_765,
			reasoning: 4_321,
			cacheRead: 7_654_321,
			cacheWrite: 234_567,
		};
		const rates = {
			input: 2.5,
			output: 12.25,
			cacheRead: 0.25,
			cacheWrite: 3.125,
			reasoning: null,
		};
		const expected =
			(tokens.input * rates.input +
				tokens.output * rates.output +
				tokens.reasoning * rates.output +
				tokens.cacheRead * rates.cacheRead +
				tokens.cacheWrite * rates.cacheWrite) /
			M;
		const mix = costMixOf(
			[key("m")],
			[priced("m", tokens)],
			[card("m", rates)],
		);
		const sum = (mix?.parts ?? []).reduce((acc, part) => acc + part.cost, 0);
		expect(Math.abs(sum - expected)).toBeLessThan(0.0001);
		expect(Math.abs((mix?.total ?? 0) - expected)).toBeLessThan(0.0001);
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
		expect(
			costMixOf([key("m")], [priced("m", { input: M })], [card("m", null)]),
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

	it("leaves out a part with no cost, whether it has no tokens or no rate", () => {
		const mix = costMixOf(
			[key("m")],
			[priced("m", { input: M, output: M, cacheRead: 0 })],
			[card("m", { input: 1, output: 3, cacheRead: 0.5, cacheWrite: null })],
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
		const odd = costMixOf(
			[key("m")],
			[
				priced("m", {
					input: 7,
					output: 11,
					cacheRead: 13,
					cacheWrite: 17,
					reasoning: 19,
				}),
			],
			[
				card("m", {
					input: 1,
					output: 1,
					cacheRead: 1,
					cacheWrite: 1,
					reasoning: 1,
				}),
			],
		);
		expect(
			(odd?.parts ?? []).reduce(
				(acc, p) => acc + Math.round(p.percent * 10),
				0,
			),
		).toBe(1000);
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

	it("each part names itself in the legend's words and has a colour of its own", () => {
		expect(COST_PARTS.map((p) => p.label)).toEqual([
			"input",
			"cache read",
			"cache write",
			"output",
			"reasoning",
		]);
		expect(new Set(COST_PARTS.map((p) => p.color)).size).toBe(5);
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
