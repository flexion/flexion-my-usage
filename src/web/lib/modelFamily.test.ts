import { describe, expect, it } from "vitest";
import { familyOf, groupModelFamilies } from "./modelFamily";
import type { ModelRow } from "./modelStacks";

function row(
	provider: string,
	model: string,
	notionalCost: number,
	tokens: number,
	unpricedTokens = 0,
): ModelRow {
	return {
		key: `${provider}/${model}`,
		provider,
		model,
		notionalCost,
		tokens,
		unpricedTokens,
	};
}

describe("familyOf", () => {
	it("names a Claude model by its tier, ignoring version and date suffixes", () => {
		expect(familyOf("claude-sonnet-4-5-20250929")).toBe("Claude Sonnet");
		expect(familyOf("claude-sonnet-4-5")).toBe("Claude Sonnet");
		expect(familyOf("claude-opus-4-1")).toBe("Claude Opus");
		expect(familyOf("claude-haiku-4-5-20251001")).toBe("Claude Haiku");
	});

	it("reads the older claude-<version>-<tier> ordering too", () => {
		expect(familyOf("claude-3-5-sonnet-20241022")).toBe("Claude Sonnet");
		expect(familyOf("claude-3-opus-20240229")).toBe("Claude Opus");
	});

	it("ignores a gateway's vendor prefix and letter case", () => {
		expect(familyOf("anthropic/claude-sonnet-4")).toBe("Claude Sonnet");
		expect(familyOf("Claude-Sonnet-4-5")).toBe("Claude Sonnet");
	});

	it("puts a model it doesn't recognise in Other", () => {
		expect(familyOf("mystery-model")).toBe("Other");
		expect(familyOf("")).toBe("Other");
	});
});

describe("groupModelFamilies", () => {
	it("is empty for no models", () => {
		expect(groupModelFamilies([])).toEqual([]);
	});

	it("groups versions of one family and sums their tokens, cost and unpriced tokens", () => {
		const [family, ...rest] = groupModelFamilies([
			row("anthropic", "claude-sonnet-4-5-20250929", 3, 1_000, 10),
			row("anthropic", "claude-sonnet-4-20250514", 1, 500, 5),
		]);
		expect(rest).toEqual([]);
		expect(family?.name).toBe("Claude Sonnet");
		expect(family?.tokens).toBe(1_500);
		expect(family?.notionalCost).toBe(4);
		expect(family?.unpricedTokens).toBe(15);
		expect(family?.models.map((m) => m.key)).toEqual([
			"anthropic/claude-sonnet-4-5-20250929",
			"anthropic/claude-sonnet-4-20250514",
		]);
	});

	it("merges the same family across providers, keeping each provider's row", () => {
		const [family] = groupModelFamilies([
			row("anthropic", "claude-sonnet-4-5", 2, 100),
			row("openrouter", "anthropic/claude-sonnet-4-5", 1, 50),
		]);
		expect(family?.name).toBe("Claude Sonnet");
		expect(family?.models).toHaveLength(2);
		expect(family?.notionalCost).toBe(3);
	});

	it("orders families by total cost, largest first, regardless of input order", () => {
		const families = groupModelFamilies([
			row("anthropic", "claude-haiku-4-5", 1, 9_000),
			row("anthropic", "claude-opus-4-1", 5, 10),
			row("anthropic", "claude-sonnet-4-5", 2, 20),
			row("anthropic", "claude-sonnet-4", 2, 20),
		]);
		expect(families.map((f) => f.name)).toEqual([
			"Claude Sonnet",
			"Claude Opus",
			"Claude Haiku",
		]);
	});

	it("breaks a cost tie by tokens, then by name, so the order is stable", () => {
		const byTokens = groupModelFamilies([
			row("anthropic", "claude-haiku-4-5", 0, 5),
			row("anthropic", "claude-opus-4-1", 0, 50),
		]);
		expect(byTokens.map((f) => f.name)).toEqual([
			"Claude Opus",
			"Claude Haiku",
		]);
		const byName = groupModelFamilies([
			row("anthropic", "claude-sonnet-4-5", 0, 5),
			row("anthropic", "claude-opus-4-1", 0, 5),
		]);
		expect(byName.map((f) => f.name)).toEqual(["Claude Opus", "Claude Sonnet"]);
	});

	it("keeps the input order of versions inside a family", () => {
		const [family] = groupModelFamilies([
			row("p", "claude-sonnet-4-5", 5, 1),
			row("p", "claude-sonnet-4", 3, 1),
			row("p", "claude-3-5-sonnet-20241022", 1, 1),
		]);
		expect(family?.models.map((m) => m.model)).toEqual([
			"claude-sonnet-4-5",
			"claude-sonnet-4",
			"claude-3-5-sonnet-20241022",
		]);
	});

	it("collects unrecognised models into one Other family, apart from known ones", () => {
		const families = groupModelFamilies([
			row("p", "claude-sonnet-4-5", 4, 1),
			row("p", "mystery-a", 0, 7, 7),
			row("p", "mystery-b", 1, 3),
		]);
		expect(families.map((f) => f.name)).toEqual(["Claude Sonnet", "Other"]);
		const other = families[1];
		expect(other?.models.map((m) => m.model)).toEqual([
			"mystery-a",
			"mystery-b",
		]);
		expect(other?.tokens).toBe(10);
		expect(other?.unpricedTokens).toBe(7);
	});

	it("a lone model is a family of one", () => {
		const [family] = groupModelFamilies([row("p", "claude-opus-4-1", 2, 30)]);
		expect(family?.name).toBe("Claude Opus");
		expect(family?.models).toHaveLength(1);
		expect(family?.tokens).toBe(30);
	});

	it("preserves the grand totals across all families", () => {
		const input = [
			row("p", "claude-sonnet-4-5", 2.5, 100, 1),
			row("p", "claude-opus-4-1", 1.5, 40),
			row("p", "mystery", 0, 9, 9),
		];
		const families = groupModelFamilies(input);
		const sum = (pick: (f: (typeof families)[number]) => number) =>
			families.reduce((acc, f) => acc + pick(f), 0);
		expect(sum((f) => f.tokens)).toBe(149);
		expect(sum((f) => f.notionalCost)).toBe(4);
		expect(sum((f) => f.unpricedTokens)).toBe(10);
		expect(sum((f) => f.models.length)).toBe(input.length);
	});
});
