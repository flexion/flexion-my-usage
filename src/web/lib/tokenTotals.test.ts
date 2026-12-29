import { describe, expect, it } from "vitest";
import type { TokenMix } from "../../usage-payload";
import { tokenTotalsOf } from "./tokenTotals";

const mix = (over: Partial<TokenMix>): TokenMix => ({
	responses: 1,
	input: 0,
	output: 0,
	reasoning: 0,
	reasoningReportedOutput: 0,
	reasoningReportedResponses: 0,
	cacheRead: 0,
	cacheWrite: 0,
	toolReportingResponses: 0,
	toolUsingResponses: 0,
	toolCalls: [],
	...over,
});

describe("tokenTotalsOf", () => {
	it("lists the five buckets in order with their sums, and the total as their sum", () => {
		const totals = tokenTotalsOf(
			mix({
				input: 100,
				cacheRead: 700,
				cacheWrite: 50,
				output: 120,
				reasoning: 30,
				reasoningReportedResponses: 1,
			}),
		);
		expect(totals.rows.map((r) => [r.label, r.tokens])).toEqual([
			["Input", 100],
			["Cache read", 700],
			["Cache write", 50],
			["Output", 120],
			["Reasoning", 30],
		]);
		expect(totals.total).toBe(1000);
	});

	it("gives shares in percent that add up to exactly 100", () => {
		const totals = tokenTotalsOf(
			mix({
				input: 1,
				cacheRead: 1,
				cacheWrite: 1,
				output: 0,
				reasoning: 0,
				reasoningReportedResponses: 1,
			}),
		);
		const shares = totals.rows.map((r) => r.share);
		expect(shares).not.toContain(null);
		const sum = (shares as number[]).reduce((a, b) => a + b, 0);
		expect(Math.round(sum * 10)).toBe(1000);
	});

	it("reports reasoning as null, with no share, when no response reported it separately", () => {
		const totals = tokenTotalsOf(
			mix({ input: 25, cacheRead: 75, output: 100, reasoning: 0 }),
		);
		const reasoning = totals.rows.find((r) => r.label === "Reasoning");
		expect(reasoning).toEqual({
			label: "Reasoning",
			tokens: null,
			share: null,
		});
		expect(totals.total).toBe(200);
		expect(totals.rows.map((r) => r.share)).toEqual([12.5, 37.5, 0, 50, null]);
	});

	it("shows a reporting source's zero reasoning as 0, not as not reported", () => {
		const totals = tokenTotalsOf(
			mix({ input: 10, reasoningReportedResponses: 1 }),
		);
		const reasoning = totals.rows.find((r) => r.label === "Reasoning");
		expect(reasoning).toEqual({ label: "Reasoning", tokens: 0, share: 0 });
	});

	it("has no shares when the window has responses but no tokens", () => {
		const totals = tokenTotalsOf(mix({}));
		expect(totals.total).toBe(0);
		expect(totals.rows.map((r) => r.share)).toEqual([
			null,
			null,
			null,
			null,
			null,
		]);
		expect(totals.rows.map((r) => r.tokens)).toEqual([0, 0, 0, 0, null]);
	});
});
