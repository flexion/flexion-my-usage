import { describe, expect, it } from "vitest";
import type { PricedTokens, RateCard } from "../../usage-payload";
import { costMixOf } from "./costMix";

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

const zero = {
	input: 0,
	output: 0,
	reasoning: 0,
	cacheRead: 0,
	cacheWrite: 0,
};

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

	it("bills the 1-hour part of the cache writes at the 1-hour rate and the rest at the cache-write rate, as one cache write part", () => {
		const mix = costMixOf(
			[key("m")],
			[priced("m", { cacheWrite: 1 * M, cacheWrite1h: 0.6 * M })],
			[card("m", { cacheWrite: 3.75, cacheWrite1h: 6 })],
		);
		// 400,000 x 3.75 USD per million + 600,000 x 6 USD per million
		expect(costOf(mix, "cacheWrite")).toBeCloseTo(5.1, 9);
		expect(mix?.parts.map((p) => p.key)).toEqual(["cacheWrite"]);
		expect(mix?.total).toBeCloseTo(5.1, 9);
	});

	it("bills every cache write at the cache-write rate when the model has no 1-hour rate", () => {
		const mix = costMixOf(
			[key("m")],
			[priced("m", { cacheWrite: 1 * M, cacheWrite1h: 0.6 * M })],
			[card("m", { cacheWrite: 3.75 })],
		);
		expect(costOf(mix, "cacheWrite")).toBeCloseTo(3.75, 9);
	});

	it("bills a family's cache writes version by version, each with its own 1-hour rate", () => {
		const mix = costMixOf(
			[key("a"), key("b")],
			[
				priced("a", { cacheWrite: 1 * M, cacheWrite1h: 1 * M }),
				priced("b", { cacheWrite: 1 * M, cacheWrite1h: 1 * M }),
			],
			[
				card("a", { cacheWrite: 3.75, cacheWrite1h: 6 }),
				card("b", { cacheWrite: 1 }),
			],
		);
		expect(costOf(mix, "cacheWrite")).toBeCloseTo(7, 9);
	});

	describe("long-context tiers", () => {
		// Base rates input 3, output 15, cache read 0.3, cache write 3.75, 1-hour 6; from 200,000 tokens
		// of input side: input 6, output 22.5, cache read 0.6, cache write 7.5, 1-hour 12.
		const rates = {
			input: 3,
			output: 15,
			cacheRead: 0.3,
			cacheWrite: 3.75,
			cacheWrite1h: 6,
			tiers: [
				{
					threshold: 200_000,
					input: 6,
					output: 22.5,
					cacheRead: 0.6,
					cacheWrite: 7.5,
					cacheWrite1h: 12,
					reasoning: null,
				},
			],
		};

		it("bills the tier's tokens at the tier's rates and the rest at the base rates, the parts adding up to the cost of the two kinds of response", () => {
			// A short response of 1 M input, 1 M output, 1 M cache read, 1 M cache write (0.5 M of them
			// 1-hour) plus a long one with the same tokens, all inside the model's totals.
			const each = {
				input: M,
				output: M,
				cacheRead: M,
				cacheWrite: M,
				cacheWrite1h: M / 2,
			};
			const mix = costMixOf(
				[key("m")],
				[
					priced("m", {
						input: 2 * M,
						output: 2 * M,
						cacheRead: 2 * M,
						cacheWrite: 2 * M,
						cacheWrite1h: M,
						tiers: [{ threshold: 200_000, reasoning: 0, ...each }],
					}),
				],
				[card("m", rates)],
			);
			const short = 3 + 15 + 0.3 + (0.5 * 3.75 + 0.5 * 6);
			const long = 6 + 22.5 + 0.6 + (0.5 * 7.5 + 0.5 * 12);
			expect(costOf(mix, "input")).toBeCloseTo(3 + 6, 9);
			expect(costOf(mix, "output")).toBeCloseTo(15 + 22.5, 9);
			expect(costOf(mix, "cacheRead")).toBeCloseTo(0.3 + 0.6, 9);
			expect(costOf(mix, "cacheWrite")).toBeCloseTo(
				0.5 * 3.75 + 0.5 * 6 + 0.5 * 7.5 + 0.5 * 12,
				9,
			);
			expect(mix?.total).toBeCloseTo(short + long, 9);
		});

		it("bills tier reasoning at the tier's output rate when the model has no reasoning rate of its own", () => {
			const mix = costMixOf(
				[key("m")],
				[
					priced("m", {
						reasoning: M,
						tiers: [
							{
								threshold: 200_000,
								input: 0,
								output: 0,
								reasoning: M,
								cacheRead: 0,
								cacheWrite: 0,
							},
						],
					}),
				],
				[card("m", { ...rates, reasoning: null })],
			);
			expect(costOf(mix, "reasoning")).toBeCloseTo(22.5, 9);
		});

		it("keeps each threshold's tokens at that threshold's rates when a model has two", () => {
			const mix = costMixOf(
				[key("m")],
				[
					priced("m", {
						input: 3 * M,
						tiers: [
							{ threshold: 200_000, ...zero, input: M },
							{ threshold: 512_000, ...zero, input: M },
						],
					}),
				],
				[
					card("m", {
						...rates,
						tiers: [
							{ ...rates.tiers[0], threshold: 200_000 },
							{ ...rates.tiers[0], threshold: 512_000, input: 12 },
						],
					}),
				],
			);
			expect(costOf(mix, "input")).toBeCloseTo(3 + 6 + 12, 9);
		});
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
