// Drives loadUsage with real Response objects - the same type a real fetch resolves to.
import { describe, expect, it } from "vitest";
import { DATA_PATH, type UsagePayload } from "../usage-payload";
import { loadUsage } from "./api";

const PAYLOAD: UsagePayload = {
	days: [],
	previous: { notionalCost: 0, tokens: 0, responses: 0 },
	efficiency: {
		responses: 0,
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
	},
	skills: { reportingResponses: 0, bySkill: [] },
	latency: { sources: [], byModel: [] },
	projects: [],
	sessions: [],
	breakdown: [],
	planMonthlyPrice: null,
	skipped: { skipped: 0, total: 1 },
};

describe("loadUsage", () => {
	it("fetches the data route and returns the parsed payload", async () => {
		const requested: string[] = [];
		const payload = await loadUsage(async (url) => {
			requested.push(url);
			return new Response(JSON.stringify(PAYLOAD));
		}, "30d");
		expect(requested).toEqual([`${DATA_PATH}?window=30d`]);
		expect(payload).toEqual(PAYLOAD);
	});

	it.each(["7d", "30d", "90d", "mtd"] as const)(
		"asks the route for the %s window",
		async (window) => {
			const requested: string[] = [];
			await loadUsage(async (url) => {
				requested.push(url);
				return new Response(JSON.stringify(PAYLOAD));
			}, window);
			expect(requested).toEqual([`/api/usage.json?window=${window}`]);
		},
	);

	it("rejects on a non-2xx status, naming it", async () => {
		await expect(
			loadUsage(
				async () => new Response("Not found\n", { status: 404 }),
				"30d",
			),
		).rejects.toThrow("couldn't load usage data (HTTP 404)");
	});
});
