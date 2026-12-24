import { describe, expect, it } from "vitest";
import type { DayBucket, SourceTotals } from "../../usage-payload";
import { activeSources, sourceRows } from "./sourceStacks";

function totals(notionalCost: number, tokens: number): SourceTotals {
	return { notionalCost, tokens, responses: 1 };
}

function day(date: string, bySource: Record<string, SourceTotals>): DayBucket {
	return {
		day: date,
		byModel: {},
		bySource,
		notionalCost: 0,
		tokens: 0,
		responses: 0,
		tokenBuckets: {
			input: 0,
			output: 0,
			reasoning: 0,
			cacheRead: 0,
			cacheWrite: 0,
		},
	};
}

const DAYS = [
	day("2026-09-01", { claude: totals(2, 100), codex: totals(1, 900) }),
	day("2026-09-02", { claude: totals(0.5, 50) }),
	day("2026-09-03", {}),
];

describe("sourceRows", () => {
	it("is one row per day, a column per source with usage that day, by cost", () => {
		expect(sourceRows(DAYS, "cost")).toEqual([
			{ date: "2026-09-01", claude: 2, codex: 1 },
			{ date: "2026-09-02", claude: 0.5 },
			{ date: "2026-09-03" },
		]);
	});

	it("reads tokens instead under the tokens measure", () => {
		expect(sourceRows(DAYS, "tokens")).toEqual([
			{ date: "2026-09-01", claude: 100, codex: 900 },
			{ date: "2026-09-02", claude: 50 },
			{ date: "2026-09-03" },
		]);
	});
});

describe("activeSources", () => {
	it("lists the sources with a positive total, in the page's order, not by size", () => {
		expect(activeSources(sourceRows(DAYS, "tokens"))).toEqual([
			"claude",
			"codex",
		]);
		expect(
			activeSources([
				{ date: "a", codex: 9, opencode: 1 },
				{ date: "b", amp: 5 },
			]),
		).toEqual(["opencode", "codex", "amp"]);
	});

	it("leaves out a source that only ever has zero in this measure", () => {
		const unpriced = [
			day("2026-09-01", { claude: totals(0, 100), codex: totals(1, 10) }),
		];
		expect(activeSources(sourceRows(unpriced, "cost"))).toEqual(["codex"]);
		expect(activeSources(sourceRows(unpriced, "tokens"))).toEqual([
			"claude",
			"codex",
		]);
	});

	it("is empty for a window with no usage", () => {
		expect(activeSources(sourceRows([day("2026-09-01", {})], "cost"))).toEqual(
			[],
		);
	});
});
