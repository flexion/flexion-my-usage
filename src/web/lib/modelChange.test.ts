import { describe, expect, it } from "vitest";
import type { PreviousModelTotals } from "../../usage-payload";
import { changeOf, previousOfFamily, previousOfModel } from "./modelChange";

function usedBefore(
	provider: string,
	model: string,
	notionalCost: number,
	tokens = 0,
	responses = 1,
): PreviousModelTotals {
	return { provider, model, notionalCost, tokens, responses };
}

const NOTHING = { notionalCost: 0, tokens: 0, responses: 0 };

describe("previousOfModel", () => {
	const previous = [
		usedBefore("anthropic", "claude-sonnet-4-5", 3, 300, 4),
		usedBefore("bedrock", "claude-sonnet-4-5", 7, 700, 6),
	];

	it("finds one model by its key, the provider included", () => {
		expect(previousOfModel(previous, "bedrock/claude-sonnet-4-5")).toEqual({
			notionalCost: 7,
			tokens: 700,
			responses: 6,
		});
	});

	it("is nothing for a model the previous window did not use", () => {
		expect(previousOfModel(previous, "anthropic/claude-opus-4-5")).toEqual(
			NOTHING,
		);
	});
});

describe("previousOfFamily", () => {
	const previous = [
		usedBefore("anthropic", "claude-sonnet-4-5", 3, 300, 4),
		usedBefore("anthropic", "claude-sonnet-3-7", 2, 20, 1),
		usedBefore(
			"bedrock",
			"us.anthropic.claude-sonnet-4-20250514-v1:0",
			5,
			50,
			2,
		),
		usedBefore("anthropic", "claude-opus-4-5", 100, 1000, 10),
		usedBefore("openai", "gpt-5", 9, 90, 3),
		usedBefore("openai", "gpt-5-2025-08-07", 4, 40, 2),
		usedBefore("openai", "gpt-5-codex", 50, 500, 5),
		usedBefore("google", "gemini-2.5-pro", 6, 60, 1),
	];

	it("sums every version of the family the previous window used, whichever provider", () => {
		expect(previousOfFamily(previous, "Claude Sonnet")).toEqual({
			notionalCost: 10,
			tokens: 370,
			responses: 7,
		});
	});

	it("sums a non-Claude family's versions, the dated ones included, and no other model", () => {
		expect(previousOfFamily(previous, "gpt-5")).toEqual({
			notionalCost: 13,
			tokens: 130,
			responses: 5,
		});
		expect(previousOfFamily(previous, "gpt-5-codex")).toEqual({
			notionalCost: 50,
			tokens: 500,
			responses: 5,
		});
		expect(previousOfFamily(previous, "gemini-2.5-pro")).toEqual({
			notionalCost: 6,
			tokens: 60,
			responses: 1,
		});
	});

	it("finds a version the window no longer lists under its family's name", () => {
		expect(
			previousOfFamily(
				[usedBefore("openai", "gpt-5-2025-08-07", 4, 40, 2)],
				"gpt-5",
			),
		).toEqual({ notionalCost: 4, tokens: 40, responses: 2 });
	});

	it("has no family called Other, whatever the previous window used", () => {
		expect(previousOfFamily(previous, "Other")).toEqual(NOTHING);
	});

	it("is nothing for a family the previous window did not use", () => {
		expect(previousOfFamily(previous, "Claude Haiku")).toEqual(NOTHING);
	});
});

describe("changeOf", () => {
	const figures = (
		notionalCost: number,
		tokens: number,
		responses: number,
	) => ({
		notionalCost,
		tokens,
		responses,
	});

	it("compares cost by the Notional Cost tile's rules: a rise is the alert, a fall good news", () => {
		expect(changeOf(figures(15, 0, 0), figures(10, 0, 0), "cost")).toEqual({
			direction: "up",
			percent: 50,
			tone: "alert",
		});
		expect(changeOf(figures(5, 0, 0), figures(10, 0, 0), "cost")).toEqual({
			direction: "down",
			percent: -50,
			tone: "good",
		});
	});

	it("calls a cost move under a cent flat, as the tile does, even from nothing", () => {
		expect(changeOf(figures(0.004, 0, 0), NOTHING, "cost").direction).toBe(
			"flat",
		);
		expect(
			changeOf(figures(10.004, 0, 0), figures(10, 0, 0), "cost").direction,
		).toBe("flat");
	});

	it("calls a cost with nothing before it new, and an alert", () => {
		expect(changeOf(figures(2, 0, 0), NOTHING, "cost")).toEqual({
			direction: "new",
			percent: null,
			tone: "alert",
		});
	});

	it("compares tokens and responses by the tiles' plain rules, with no tone to flag", () => {
		expect(changeOf(figures(1, 150, 0), figures(99, 100, 0), "tokens")).toEqual(
			{ direction: "up", percent: 50, tone: "neutral" },
		);
		expect(changeOf(figures(1, 0, 1), figures(99, 0, 4), "responses")).toEqual({
			direction: "down",
			percent: -75,
			tone: "neutral",
		});
		expect(changeOf(figures(0, 3, 0), NOTHING, "tokens").direction).toBe("new");
	});

	it("has nothing to say when the measure was nothing in both windows", () => {
		expect(changeOf(figures(0, 5, 1), figures(0, 9, 1), "cost").direction).toBe(
			"none",
		);
	});
});
