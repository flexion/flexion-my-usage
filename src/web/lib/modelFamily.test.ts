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

	it("reads the spellings real gateways use: github-copilot dots, Bedrock region and version suffix", () => {
		expect(familyOf("claude-opus-4.7")).toBe("Claude Opus");
		expect(familyOf("us.anthropic.claude-sonnet-4-5-20250929-v1:0")).toBe(
			"Claude Sonnet",
		);
	});

	it("takes whatever tier word follows claude, not a fixed list", () => {
		expect(familyOf("claude-fable-5-1")).toBe("Claude Fable");
		expect(familyOf("claude-3-5-fable")).toBe("Claude Fable");
	});

	it("puts anything that isn't a Claude id in Other, by design", () => {
		expect(familyOf("mystery-model")).toBe("Other");
		expect(familyOf("gpt-5")).toBe("Other");
		expect(familyOf("gemini-flash-latest")).toBe("Other");
		expect(familyOf("grok-4")).toBe("Other");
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

	it("a lone model is a family of one, with its own totals", () => {
		const [family, ...rest] = groupModelFamilies([
			row("p", "claude-opus-4-1", 2, 30, 3),
		]);
		expect(rest).toEqual([]);
		expect(family?.name).toBe("Claude Opus");
		expect(family?.models).toHaveLength(1);
		expect(family?.tokens).toBe(30);
		expect(family?.notionalCost).toBe(2);
		expect(family?.unpricedTokens).toBe(3);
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

	it("orders families by total cost, even when a single model outranks each version of a bigger family", () => {
		const families = groupModelFamilies([
			row("anthropic", "claude-opus-4-1", 3, 10),
			row("anthropic", "claude-sonnet-4-5", 2, 20),
			row("anthropic", "claude-sonnet-4", 2, 20),
			row("anthropic", "claude-haiku-4-5", 1, 9_000),
		]);
		expect(families.map((f) => [f.name, f.notionalCost])).toEqual([
			["Claude Sonnet", 4],
			["Claude Opus", 3],
			["Claude Haiku", 1],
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

	it("keeps the input order of versions inside a family, even when it isn't cost order", () => {
		const [family] = groupModelFamilies([
			row("p", "claude-sonnet-4-5", 1, 1),
			row("p", "claude-sonnet-4", 5, 1),
			row("p", "claude-3-5-sonnet-20241022", 3, 1),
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

	it("ranks Other by cost like any family, so it can lead", () => {
		const families = groupModelFamilies([
			row("p", "claude-sonnet-4-5", 2, 1),
			row("p", "gpt-5", 3, 1),
			row("p", "grok-4", 2, 1),
		]);
		expect(families.map((f) => [f.name, f.notionalCost])).toEqual([
			["Other", 5],
			["Claude Sonnet", 2],
		]);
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
