import { describe, expect, it } from "vitest";
import type { DayBucket, TokenBuckets } from "../../usage-payload";
import { activeTokenBuckets, tokenBucketRows } from "./tokenBucketSeries";

function day(
	date: string,
	tokenBuckets: Partial<TokenBuckets> = {},
): DayBucket {
	return {
		day: date,
		byModel: {},
		bySource: {},
		notionalCost: 0,
		tokens: 0,
		responses: 0,
		tokenBuckets: {
			input: 0,
			output: 0,
			reasoning: 0,
			cacheRead: 0,
			cacheWrite: 0,
			...tokenBuckets,
		},
	};
}

describe("tokenBucketRows", () => {
	it("makes one row per day with a column per bucket, quiet days zero-filled", () => {
		expect(
			tokenBucketRows([
				day("2026-09-01", {
					input: 100,
					output: 40,
					cacheRead: 900,
					cacheWrite: 7,
					reasoning: 3,
				}),
				day("2026-09-02"),
			]),
		).toEqual([
			{
				date: "2026-09-01",
				input: 100,
				output: 40,
				cacheRead: 900,
				cacheWrite: 7,
				reasoning: 3,
			},
			{
				date: "2026-09-02",
				input: 0,
				output: 0,
				cacheRead: 0,
				cacheWrite: 0,
				reasoning: 0,
			},
		]);
	});
});

describe("activeTokenBuckets", () => {
	it("lists the buckets with tokens anywhere in the window, in stacking order", () => {
		const rows = tokenBucketRows([
			day("2026-09-01", { reasoning: 5, input: 1 }),
			day("2026-09-02", { cacheRead: 2 }),
		]);
		expect(activeTokenBuckets(rows)).toEqual([
			"input",
			"cacheRead",
			"reasoning",
		]);
	});

	it("is empty for a window with no tokens", () => {
		expect(activeTokenBuckets(tokenBucketRows([day("2026-09-01")]))).toEqual(
			[],
		);
	});
});
