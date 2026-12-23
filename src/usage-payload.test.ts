import { describe, expect, it } from "vitest";
import {
	type DayBucket,
	periodTotals,
	type UsagePayload,
	usagePayloadJson,
} from "./usage-payload.js";

describe("usagePayloadJson", () => {
	it("round-trips the payload through JSON unchanged", () => {
		const payload: UsagePayload = {
			days: [
				{
					day: "2026-09-23",
					byModel: {
						"anthropic\u0000claude-sonnet-4-5": {
							provider: "anthropic",
							model: "claude-sonnet-4-5",
							notionalCost: 1.25,
							tokens: 1000,
							unpricedTokens: 0,
						},
					},
					notionalCost: 1.25,
					tokens: 1000,
					responses: 2,
				},
			],
			previous: { notionalCost: 0.5, tokens: 400, responses: 1 },
			skipped: { skipped: 1, total: 3 },
		};
		expect(JSON.parse(usagePayloadJson(payload))).toEqual(payload);
	});
});

describe("periodTotals", () => {
	const day = (notionalCost: number, tokens: number, responses: number) =>
		({ day: "d", byModel: {}, notionalCost, tokens, responses }) as DayBucket;

	it("sums each day's cost, tokens and responses", () => {
		expect(periodTotals([day(1.5, 100, 2), day(0.25, 50, 1)])).toEqual({
			notionalCost: 1.75,
			tokens: 150,
			responses: 3,
		});
	});

	it("is all zeros for no days", () => {
		expect(periodTotals([])).toEqual({
			notionalCost: 0,
			tokens: 0,
			responses: 0,
		});
	});
});
