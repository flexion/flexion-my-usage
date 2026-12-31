import { describe, expect, it } from "vitest";
import { groupModelFamilies } from "./modelFamily";
import { type RankMeasure, rankBy } from "./modelRanking";
import { findModels } from "./modelSearch";
import type { ModelRow } from "./modelStacks";

function row(
	provider: string,
	model: string,
	notionalCost: number,
	tokens = 100,
): ModelRow {
	return {
		key: `${provider}/${model}`,
		provider,
		model,
		notionalCost,
		tokens,
		unpricedTokens: 0,
		responses: 1,
	};
}

/** The bare model id, as the By Model table labels a model no other provider shares. */
const bare = (key: string) => key.replace(/^[^/]+\//, "");

/** Opus (two versions) $8, Sonnet (two) $3.50, and a gpt-5.1 alone, $1: in this order. */
const catalog = () => [
	row("anthropic", "claude-opus-4-8", 5, 500),
	row("anthropic", "claude-opus-4-7", 3, 300),
	row("anthropic", "claude-sonnet-4-5", 2, 900),
	row("anthropic", "claude-sonnet-4", 1.5, 100),
	row("openai", "gpt-5.1", 1, 50),
];

const families = (
	rows: ModelRow[] = catalog(),
	measure: RankMeasure = "cost",
) => groupModelFamilies(rankBy(rows, measure), measure);

const find = (
	query: string,
	rows: ModelRow[] = catalog(),
	labelFor: (key: string) => string = bare,
) => findModels(families(rows), query, labelFor);

const ids = (query: string, rows?: ModelRow[]) =>
	find(query, rows).map((match) => match.id);

describe("findModels", () => {
	it("returns a model as its key, its label and the kind 'model'", () => {
		expect(find("gpt")).toEqual([
			{
				id: "openai/gpt-5.1",
				label: "gpt-5.1",
				spokenName: "gpt-5.1",
				kind: "model",
			},
		]);
	});

	it("returns a family as its name, for id and label, and the kind 'family'", () => {
		expect(find("claude opus")[0]).toEqual({
			id: "Claude Opus",
			label: "Claude Opus",
			spokenName: "Claude Opus",
			kind: "family",
		});
	});

	describe("words", () => {
		it("needs every word to match: a word no part of the model has rules it out", () => {
			expect(ids("opus gpt")).toEqual([]);
			expect(ids("opus 4 haiku")).toEqual([]);
		});

		it("takes the words in any order", () => {
			expect(ids("opus 4.8")).toEqual(["anthropic/claude-opus-4-8"]);
			expect(ids("4-8 opus")).toEqual(["anthropic/claude-opus-4-8"]);
			expect(ids("8 4 claude opus")).toEqual(["anthropic/claude-opus-4-8"]);
		});

		it("finds gpt-5.1 by '5 1' and nothing else", () => {
			expect(ids("5 1")).toEqual(["openai/gpt-5.1"]);
		});

		it("finds a model on the start of a word, as it is typed", () => {
			expect(ids("opu 4-")).toEqual([
				"anthropic/claude-opus-4-8",
				"anthropic/claude-opus-4-7",
			]);
		});

		it("matches the start of a word, not a fragment from the middle of one: 'pus' does not find opus", () => {
			expect(ids("pus")).toEqual([]);
			expect(ids("laude")).toEqual([]);
			expect(ids("pus 4")).toEqual([]);
		});
	});

	describe("case and separators", () => {
		it("ignores case, in the query and in the id", () => {
			expect(ids("OPUS 4.8")).toEqual(["anthropic/claude-opus-4-8"]);
			const shouting = [row("p", "Claude-Opus-4-8", 1)];
			expect(find("claude opus 4 8", shouting, (k) => bare(k))).toHaveLength(1);
		});

		it("treats - . _ : / and spaces as the same thing, in the query", () => {
			for (const query of [
				"claude-opus-4-8",
				"claude.opus.4.8",
				"claude_opus_4_8",
				"claude:opus:4:8",
				"claude/opus/4/8",
				"claude opus 4 8",
				"claude _.opus-/4:8",
			]) {
				expect(ids(query), query).toEqual(["anthropic/claude-opus-4-8"]);
			}
		});

		it("treats them as the same thing in the id too: a dotted, coloned or underscored id is found by hyphens and spaces", () => {
			const rows = [
				row("bedrock", "us.anthropic.claude-sonnet-4-5-v1:0", 2),
				row("github", "claude_opus_4.7", 1),
			];
			expect(ids("sonnet 4-5 v1 0", rows)).toEqual([
				"bedrock/us.anthropic.claude-sonnet-4-5-v1:0",
			]);
			expect(ids("opus 4-7", rows)).toEqual(["github/claude_opus_4.7"]);
		});

		it("ignores leading, trailing and repeated separators", () => {
			expect(ids("  - opus --  4 . 8 / ")).toEqual([
				"anthropic/claude-opus-4-8",
			]);
		});
	});

	describe("a query that is nothing", () => {
		it("matches nothing when empty", () => {
			expect(find("")).toEqual([]);
		});

		it("matches nothing when only spaces or separators", () => {
			expect(find("   ")).toEqual([]);
			expect(find("-")).toEqual([]);
			expect(find(" - . _ : / ")).toEqual([]);
		});

		it("matches nothing when no model has the word", () => {
			expect(find("llama")).toEqual([]);
		});

		it("searches only ids and names: the figures a row carries (tokens 300, 900, 500) are not words of it", () => {
			// catalog(): claude-opus-4-7 has 300 tokens, claude-sonnet-4-5 900, claude-opus-4-8 500.
			expect(ids("300")).toEqual([]);
			expect(ids("900")).toEqual([]);
			expect(ids("500")).toEqual([]);
		});
	});

	describe("the spoken name of a match", () => {
		const gpt5 = () => [
			row("openai", "gpt-5", 2),
			row("openai", "gpt-5-2025-08-07", 1),
		];

		it("adds 'family' to a family whose name is also one of its versions' labels, and leaves the label as the id", () => {
			expect(find("gpt", gpt5())).toEqual([
				{
					id: "gpt-5",
					label: "gpt-5",
					spokenName: "gpt-5 family",
					kind: "family",
				},
				{
					id: "openai/gpt-5",
					label: "gpt-5",
					spokenName: "gpt-5",
					kind: "model",
				},
				{
					id: "openai/gpt-5-2025-08-07",
					label: "gpt-5-2025-08-07",
					spokenName: "gpt-5-2025-08-07",
					kind: "model",
				},
			]);
		});

		it("leaves a family no version shares a name with as it is", () => {
			const rows = [
				row("openai", "gpt-4o-2024-05-13", 2),
				row("openai", "gpt-4o-2024-08-06", 1),
			];
			expect(find("gpt", rows)[0]).toEqual({
				id: "gpt-4o",
				label: "gpt-4o",
				spokenName: "gpt-4o",
				kind: "family",
			});
		});
	});

	describe("what a model is matched on", () => {
		it("matches on the label the table shows, which can differ from the id", () => {
			const rows = [row("p", "x-1", 2), row("p", "y-2", 1)];
			const labelFor = (key: string) => (key === "p/x-1" ? "Fancy Name" : key);
			expect(find("fancy", rows, labelFor).map((m) => m.id)).toEqual(["p/x-1"]);
			expect(find("FANCY NAME", rows, labelFor).map((m) => m.label)).toEqual([
				"Fancy Name",
			]);
		});

		it("matches on the provider/model key too, so a provider's name finds its models", () => {
			expect(ids("openai")).toEqual(["openai/gpt-5.1"]);
			expect(ids("anthropic opus 4.7")).toEqual(["anthropic/claude-opus-4-7"]);
		});

		it("reads a key whose model id has a slash of its own as separated words", () => {
			const rows = [row("openrouter", "anthropic/claude-opus-4-8", 1)];
			expect(ids("openrouter", rows)).toEqual([
				"openrouter/anthropic/claude-opus-4-8",
			]);
			expect(ids("anthropic/claude opus", rows)).toEqual([
				"openrouter/anthropic/claude-opus-4-8",
			]);
		});

		it("matches a model whose label is its key when two providers share an id", () => {
			const rows = [row("a", "gpt-5.1", 2), row("b", "gpt-5.1", 1)];
			const labelFor = (key: string) => key;
			expect(find("b gpt", rows, labelFor)).toEqual([
				{
					id: "b/gpt-5.1",
					label: "b/gpt-5.1",
					spokenName: "b/gpt-5.1",
					kind: "model",
				},
			]);
		});
	});

	describe("a family", () => {
		it("matches on its name, and is listed ahead of its versions", () => {
			expect(ids("sonnet")).toEqual([
				"Claude Sonnet",
				"anthropic/claude-sonnet-4-5",
				"anthropic/claude-sonnet-4",
			]);
		});

		it("is not found by its versions' provider, which is not in its name", () => {
			expect(ids("anthropic sonnet")).toEqual([
				"anthropic/claude-sonnet-4-5",
				"anthropic/claude-sonnet-4",
			]);
		});

		it("is not found by a word only its versions have", () => {
			expect(ids("sonnet 4")).toEqual([
				"anthropic/claude-sonnet-4-5",
				"anthropic/claude-sonnet-4",
			]);
			expect(ids("sonnet 4")).not.toContain("Claude Sonnet");
		});

		it("is found by its name in any order, case and separators", () => {
			expect(ids("SONNET-claude")).toContain("Claude Sonnet");
			expect(ids("sonnet_claude")).toContain("Claude Sonnet");
		});

		it("is not a family when it has one model: the table shows that model as a plain row", () => {
			// Claude Opus has one version here, and gpt-5.1 is alone in its family.
			const rows = [row("p", "claude-opus-4-8", 2), row("p", "gpt-5.1", 1)];
			expect(find("opus", rows).map((m) => [m.id, m.kind])).toEqual([
				["p/claude-opus-4-8", "model"],
			]);
			expect(find("other", rows)).toEqual([]);
			expect(find("gpt", rows).map((m) => [m.id, m.kind])).toEqual([
				["p/gpt-5.1", "model"],
			]);
			expect(find("claude", rows).map((m) => m.kind)).toEqual(["model"]);
		});

		it("is found by a non-Claude family's own id when it has several versions", () => {
			const rows = [
				row("openai", "gpt-5", 3),
				row("openai", "gpt-5-2025-08-07", 2),
				row("openai", "gpt-5-codex", 1),
			];
			expect(find("gpt 5", rows).map((m) => [m.id, m.kind])).toEqual([
				["gpt-5", "family"],
				["openai/gpt-5", "model"],
				["openai/gpt-5-2025-08-07", "model"],
				["openai/gpt-5-codex", "model"],
			]);
			expect(ids("2025", rows)).toEqual(["openai/gpt-5-2025-08-07"]);
		});

		it("is never found as Other: models that are not Claude each answer to their own name", () => {
			const rows = [row("openai", "gpt-5.1", 2), row("local", "qwen-3", 1)];
			expect(ids("other", rows)).toEqual([]);
			expect(ids("qwen", rows)).toEqual(["local/qwen-3"]);
		});
	});

	describe("order", () => {
		it("lists matches in the families' order, each family ahead of its versions, as the table has them", () => {
			expect(ids("claude")).toEqual([
				"Claude Opus",
				"anthropic/claude-opus-4-8",
				"anthropic/claude-opus-4-7",
				"Claude Sonnet",
				"anthropic/claude-sonnet-4-5",
				"anthropic/claude-sonnet-4",
			]);
		});

		it("follows the order it is given, not an alphabetical or cost order of its own", () => {
			const byTokens = findModels(
				families(catalog(), "tokens"),
				"claude",
				bare,
			).map((m) => m.id);
			// Ranked by tokens, Sonnet (1,000) is ahead of Opus (800), and 4-5 ahead of 4.
			expect(byTokens).toEqual([
				"Claude Sonnet",
				"anthropic/claude-sonnet-4-5",
				"anthropic/claude-sonnet-4",
				"Claude Opus",
				"anthropic/claude-opus-4-8",
				"anthropic/claude-opus-4-7",
			]);
		});

		it("lists a plain row between the families ranked ahead of it and behind it, where the table has it", () => {
			// Opus $8, then a lone cohere model $4, then Sonnet $3.50: all three match "c".
			const rows = [...catalog(), row("cohere", "command-r", 4, 10)];
			expect(ids("c", rows)).toEqual([
				"Claude Opus",
				"anthropic/claude-opus-4-8",
				"anthropic/claude-opus-4-7",
				"cohere/command-r",
				"Claude Sonnet",
				"anthropic/claude-sonnet-4-5",
				"anthropic/claude-sonnet-4",
			]);
		});
	});
});
