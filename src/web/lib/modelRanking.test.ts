import { describe, expect, it } from "vitest";
import {
	compareByMeasure,
	measureTotal,
	measureValue,
	rankBy,
	shareOf,
} from "./modelRanking";
import type { ModelRow } from "./modelStacks";

function row(
	model: string,
	notionalCost: number,
	tokens: number,
	responses: number,
): ModelRow {
	return {
		key: `p/${model}`,
		provider: "p",
		model,
		notionalCost,
		tokens,
		unpricedTokens: 0,
		responses,
	};
}

const FIGURES = { notionalCost: 2.5, tokens: 300, responses: 4 };

describe("measureValue", () => {
	it("reads the figure the measure names", () => {
		expect(measureValue(FIGURES, "cost")).toBe(2.5);
		expect(measureValue(FIGURES, "tokens")).toBe(300);
		expect(measureValue(FIGURES, "responses")).toBe(4);
	});
});

describe("measureTotal", () => {
	it("sums the measure over the items, 0 for none", () => {
		const items = [FIGURES, { notionalCost: 0.5, tokens: 100, responses: 1 }];
		expect(measureTotal(items, "cost")).toBe(3);
		expect(measureTotal(items, "tokens")).toBe(400);
		expect(measureTotal(items, "responses")).toBe(5);
		expect(measureTotal([], "cost")).toBe(0);
	});
});

describe("shareOf", () => {
	it("is the part's fraction of the whole", () => {
		expect(shareOf(1, 4)).toBe(0.25);
		expect(shareOf(4, 4)).toBe(1);
	});

	it("is 0 when there is no whole to divide by, never NaN", () => {
		expect(shareOf(0, 0)).toBe(0);
		expect(shareOf(1, -1)).toBe(0);
	});
});

describe("compareByMeasure", () => {
	const order = (
		measure: "cost" | "tokens" | "responses",
		a: ModelRow,
		b: ModelRow,
	) => Math.sign(compareByMeasure(measure)(a, b));

	it("puts the larger value of the measure first", () => {
		expect(order("cost", row("a", 2, 1, 1), row("b", 1, 9, 9))).toBe(-1);
		expect(order("tokens", row("a", 9, 1, 9), row("b", 1, 2, 1))).toBe(1);
		expect(order("responses", row("a", 1, 1, 3), row("b", 1, 1, 2))).toBe(-1);
	});

	it("breaks a tie by cost, then tokens, then responses, and calls identical figures equal", () => {
		expect(order("tokens", row("a", 1, 5, 1), row("b", 2, 5, 1))).toBe(1);
		expect(order("responses", row("a", 1, 6, 1), row("b", 1, 5, 1))).toBe(-1);
		expect(order("tokens", row("a", 1, 5, 2), row("b", 1, 5, 1))).toBe(-1);
		expect(order("cost", row("a", 1, 5, 1), row("b", 1, 5, 1))).toBe(0);
	});
});

describe("rankBy", () => {
	const models = [
		row("a", 1, 500, 2),
		row("b", 3, 100, 1),
		row("c", 2, 300, 9),
	];

	it("orders the models by each measure, largest first", () => {
		expect(rankBy(models, "cost").map((m) => m.model)).toEqual(["b", "c", "a"]);
		expect(rankBy(models, "tokens").map((m) => m.model)).toEqual([
			"a",
			"c",
			"b",
		]);
		expect(rankBy(models, "responses").map((m) => m.model)).toEqual([
			"c",
			"a",
			"b",
		]);
	});

	it("ties on everything come out by key, and the input is left as it was", () => {
		const tied = [row("z", 1, 1, 1), row("a", 1, 1, 1)];
		expect(rankBy(tied, "cost").map((m) => m.model)).toEqual(["a", "z"]);
		expect(tied.map((m) => m.model)).toEqual(["z", "a"]);
	});
});
