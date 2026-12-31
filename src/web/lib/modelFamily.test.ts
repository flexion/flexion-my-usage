import { describe, expect, it } from "vitest";
import {
	familyOf,
	groupModelFamilies,
	spokenFamilyName,
} from "./modelFamily";
import type { RankMeasure } from "./modelRanking";
import type { ModelRow } from "./modelStacks";

function row(
	provider: string,
	model: string,
	notionalCost: number,
	tokens: number,
	unpricedTokens = 0,
	responses = 1,
): ModelRow {
	return {
		key: `${provider}/${model}`,
		provider,
		model,
		notionalCost,
		tokens,
		unpricedTokens,
		responses,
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

	it("names a non-Claude model by its own id", () => {
		expect(familyOf("gpt-5")).toBe("gpt-5");
		expect(familyOf("gpt-5-codex")).toBe("gpt-5-codex");
		expect(familyOf("gpt-5.1")).toBe("gpt-5.1");
		expect(familyOf("o3")).toBe("o3");
		expect(familyOf("grok-code-fast-1")).toBe("grok-code-fast-1");
		expect(familyOf("codex-auto-review")).toBe("codex-auto-review");
		expect(familyOf("mystery-model")).toBe("mystery-model");
	});

	it("shares one family between a non-Claude model and its dated versions", () => {
		expect(familyOf("gpt-5-2025-08-07")).toBe("gpt-5");
		expect(familyOf("gpt-5-20250806")).toBe("gpt-5");
		expect(familyOf("gemini-2.5-pro-preview-05-06")).toBe("gemini-2.5-pro");
		expect(familyOf("gemini-2.5-pro")).toBe("gemini-2.5-pro");
	});

	it("keeps a non-Claude id's case, and strips its markers whatever their case", () => {
		expect(familyOf("Qwen3-Coder-30B-2025-07-31")).toBe("Qwen3-Coder-30B");
		expect(familyOf("Gemini-2.5-Pro-Preview")).toBe("Gemini-2.5-Pro");
		expect(familyOf("Gemini-Flash-LATEST")).toBe("Gemini-Flash");
	});

	it("strips a trailing -preview, -latest, @date or -v1:0 marker", () => {
		expect(familyOf("gemini-2.5-pro-preview")).toBe("gemini-2.5-pro");
		expect(familyOf("gemini-flash-latest")).toBe("gemini-flash");
		expect(familyOf("mistral-large@20250929")).toBe("mistral-large");
		expect(familyOf("amazon.nova-pro-v1:0")).toBe("amazon.nova-pro");
	});

	it("strips stacked markers, so a dated preview shares a family with the undated one", () => {
		expect(familyOf("o1-preview-2024-09-12")).toBe("o1");
		expect(familyOf("o1-preview")).toBe("o1");
		expect(familyOf("gpt-4o-realtime-preview-2024-12-17")).toBe(
			"gpt-4o-realtime",
		);
		expect(familyOf("gpt-4o-realtime-preview")).toBe("gpt-4o-realtime");
	});

	it("reads Google's -preview-MM-YYYY as a marker", () => {
		expect(familyOf("gemini-2.5-flash-preview-09-2025")).toBe(
			"gemini-2.5-flash",
		);
		expect(familyOf("gemini-2.5-flash")).toBe("gemini-2.5-flash");
	});

	it("reads a Vertex-style Claude id with an @date as its tier", () => {
		expect(familyOf("claude-3-7-sonnet@20250219")).toBe("Claude Sonnet");
		expect(familyOf("claude-3-5-haiku@20241022")).toBe("Claude Haiku");
	});

	it("reads a non-Claude model after any gateway path", () => {
		expect(familyOf("openai/gpt-5")).toBe("gpt-5");
		expect(familyOf("openrouter/openai/gpt-5-2025-08-07")).toBe("gpt-5");
		expect(familyOf("google/gemini-2.5-pro-preview-05-06")).toBe(
			"gemini-2.5-pro",
		);
	});

	it("keeps unrelated non-Claude models in families of their own", () => {
		const ids = [
			"gpt-5",
			"gpt-5-codex",
			"gpt-5.1",
			"gpt-4o",
			"o3",
			"o3-mini",
			"gemini-2.5-pro",
			"gemini-2.5-flash",
			"grok-4",
			"grok-code-fast-1",
			"codex-auto-review",
		];
		expect(new Set(ids.map(familyOf)).size).toBe(ids.length);
	});
});

describe("groupModelFamilies", () => {
	const group = (models: ModelRow[], measure: RankMeasure = "cost") =>
		groupModelFamilies(models, measure);

	it("is empty for no models", () => {
		expect(group([])).toEqual([]);
	});

	it("groups versions of one family and sums their tokens, cost and unpriced tokens", () => {
		const [family, ...rest] = group([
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

	it("marks a family overridden when any of its versions is", () => {
		const [family] = group([
			{ ...row("p", "claude-sonnet-4", 1, 10), overridden: true },
			row("p", "claude-sonnet-4-5", 3, 10),
		]);
		expect(family?.overridden).toBe(true);
		const [plain] = group([row("p", "claude-sonnet-4-5", 3, 10)]);
		expect(plain).not.toHaveProperty("overridden");
	});

	it("marks a family list-priced when any of its versions is", () => {
		const [family] = group([
			{ ...row("p", "claude-sonnet-4", 1, 10), listPriced: true },
			row("p", "claude-sonnet-4-5", 3, 10),
		]);
		expect(family?.listPriced).toBe(true);
		const [plain] = group([row("p", "claude-sonnet-4-5", 3, 10)]);
		expect(plain).not.toHaveProperty("listPriced");
	});

	it("sums the versions' responses too", () => {
		const [family] = group([
			row("p", "claude-sonnet-4-5", 3, 10, 0, 7),
			row("p", "claude-sonnet-4", 1, 10, 0, 5),
		]);
		expect(family?.responses).toBe(12);
	});

	it("a lone model is a family of one, with its own totals", () => {
		const [family, ...rest] = group([row("p", "claude-opus-4-1", 2, 30, 3)]);
		expect(rest).toEqual([]);
		expect(family?.name).toBe("Claude Opus");
		expect(family?.models).toHaveLength(1);
		expect(family?.tokens).toBe(30);
		expect(family?.notionalCost).toBe(2);
		expect(family?.unpricedTokens).toBe(3);
	});

	it("merges the same family across providers, keeping each provider's row", () => {
		const [family] = group([
			row("anthropic", "claude-sonnet-4-5", 2, 100),
			row("openrouter", "anthropic/claude-sonnet-4-5", 1, 50),
		]);
		expect(family?.name).toBe("Claude Sonnet");
		expect(family?.models).toHaveLength(2);
		expect(family?.notionalCost).toBe(3);
	});

	it("orders families by total cost, even when a single model outranks each version of a bigger family", () => {
		const families = group([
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
		const byTokens = group([
			row("anthropic", "claude-haiku-4-5", 0, 5),
			row("anthropic", "claude-opus-4-1", 0, 50),
		]);
		expect(byTokens.map((f) => f.name)).toEqual([
			"Claude Opus",
			"Claude Haiku",
		]);
		const byName = group([
			row("anthropic", "claude-sonnet-4-5", 0, 5),
			row("anthropic", "claude-opus-4-1", 0, 5),
		]);
		expect(byName.map((f) => f.name)).toEqual(["Claude Opus", "Claude Sonnet"]);
	});

	it("keeps the input order of versions inside a family, even when it isn't cost order", () => {
		const [family] = group([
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

	it("puts dated versions of one non-Claude model in one family, apart from every other model", () => {
		const families = group([
			row("p", "claude-sonnet-4-5", 4, 1),
			row("p", "gpt-5", 3, 7, 7),
			row("p", "gpt-5-2025-08-07", 1, 3),
			row("p", "gpt-5-codex", 2, 5),
			row("p", "mystery", 0, 2, 2),
		]);
		// gpt-5 ties Claude Sonnet on cost ($4) and wins on tokens (10 against 1).
		expect(families.map((f) => f.name)).toEqual([
			"gpt-5",
			"Claude Sonnet",
			"gpt-5-codex",
			"mystery",
		]);
		const gpt5 = families.find((f) => f.name === "gpt-5");
		expect(gpt5?.models.map((m) => m.model)).toEqual([
			"gpt-5",
			"gpt-5-2025-08-07",
		]);
		expect(gpt5?.tokens).toBe(10);
		expect(gpt5?.unpricedTokens).toBe(7);
	});

	it("keeps a lone non-Claude model a family of one, named by its id", () => {
		const [family, ...rest] = group([row("p", "gpt-5-codex", 2, 5)]);
		expect(rest).toEqual([]);
		expect(family?.name).toBe("gpt-5-codex");
		expect(family?.models).toHaveLength(1);
	});

	it("ranks a non-Claude family by its summed cost like any family, so it can lead", () => {
		const families = group([
			row("p", "claude-sonnet-4-5", 2, 1),
			row("p", "gpt-5", 3, 1),
			row("p", "gpt-5-2025-08-07", 2, 1),
			row("p", "grok-4", 4, 1),
		]);
		expect(families.map((f) => [f.name, f.notionalCost])).toEqual([
			["gpt-5", 5],
			["grok-4", 4],
			["Claude Sonnet", 2],
		]);
	});

	it("orders families by the chosen measure, ranking cost, tokens and responses each their own way", () => {
		const input = [
			row("p", "claude-opus-4-1", 9, 10, 0, 1),
			row("p", "claude-sonnet-4-5", 5, 20, 0, 2),
			row("p", "claude-haiku-4-5", 1, 5, 0, 30),
		];
		const names = (measure: RankMeasure) =>
			group(input, measure).map((f) => f.name);
		expect(names("cost")).toEqual([
			"Claude Opus",
			"Claude Sonnet",
			"Claude Haiku",
		]);
		expect(names("tokens")).toEqual([
			"Claude Sonnet",
			"Claude Opus",
			"Claude Haiku",
		]);
		expect(names("responses")).toEqual([
			"Claude Haiku",
			"Claude Sonnet",
			"Claude Opus",
		]);
	});

	it("breaks a tie on the chosen measure by cost, then tokens, then responses, then name", () => {
		const names = (
			measure: "tokens" | "responses",
			input: ReturnType<typeof row>[],
		) => group(input, measure).map((f) => f.name);
		// Equal tokens: the dearer family first.
		expect(
			names("tokens", [
				row("p", "claude-haiku-4-5", 1, 10),
				row("p", "claude-opus-4-1", 2, 10),
			]),
		).toEqual(["Claude Opus", "Claude Haiku"]);
		// Equal responses and cost: more tokens first.
		expect(
			names("responses", [
				row("p", "claude-haiku-4-5", 1, 10),
				row("p", "claude-opus-4-1", 1, 20),
			]),
		).toEqual(["Claude Opus", "Claude Haiku"]);
		// Equal tokens and cost: more responses first.
		expect(
			names("tokens", [
				row("p", "claude-haiku-4-5", 1, 10, 0, 1),
				row("p", "claude-opus-4-1", 1, 10, 0, 4),
			]),
		).toEqual(["Claude Opus", "Claude Haiku"]);
		// Everything equal: by name.
		expect(
			names("responses", [
				row("p", "claude-sonnet-4-5", 1, 10),
				row("p", "claude-opus-4-1", 1, 10),
			]),
		).toEqual(["Claude Opus", "Claude Sonnet"]);
	});

	it("preserves the grand totals across all families", () => {
		const input = [
			row("p", "claude-sonnet-4-5", 2.5, 100, 1),
			row("p", "claude-opus-4-1", 1.5, 40),
			row("p", "mystery", 0, 9, 9),
		];
		const families = group(input);
		const sum = (pick: (f: (typeof families)[number]) => number) =>
			families.reduce((acc, f) => acc + pick(f), 0);
		expect(sum((f) => f.tokens)).toBe(149);
		expect(sum((f) => f.notionalCost)).toBe(4);
		expect(sum((f) => f.unpricedTokens)).toBe(10);
		expect(sum((f) => f.responses)).toBe(3);
		expect(sum((f) => f.models.length)).toBe(input.length);
	});
});

describe("spokenFamilyName", () => {
	const bare = (key: string) => key.replace(/^[^/]+\//, "");
	const familyOfRows = (...models: string[]) => {
		const [family] = groupModelFamilies(
			models.map((model, i) => ({
				key: `p/${model}`,
				provider: "p",
				model,
				notionalCost: 10 - i,
				tokens: 1,
				unpricedTokens: 0,
				responses: 1,
			})),
			"cost",
		);
		return family as ReturnType<typeof groupModelFamilies>[number];
	};

	it("adds 'family' when a version is labeled exactly as the family is named", () => {
		expect(
			spokenFamilyName(familyOfRows("gpt-5", "gpt-5-2025-08-07"), bare),
		).toBe("gpt-5 family");
	});

	it("leaves the name when no version is labeled as the family is", () => {
		expect(
			spokenFamilyName(
				familyOfRows("claude-sonnet-4-5", "claude-sonnet-4"),
				bare,
			),
		).toBe("Claude Sonnet");
		expect(
			spokenFamilyName(
				familyOfRows("gpt-4o-2024-05-13", "gpt-4o-2024-08-06"),
				bare,
			),
		).toBe("gpt-4o");
	});

	it("reads the label the table shows, not the id", () => {
		const family = familyOfRows("gpt-5", "gpt-5-2025-08-07");
		expect(spokenFamilyName(family, (key) => `${bare(key)} (x)`)).toBe("gpt-5");
	});

	it("leaves a family of one model alone: it is the model's plain row", () => {
		expect(spokenFamilyName(familyOfRows("gpt-5"), bare)).toBe("gpt-5");
	});
});
