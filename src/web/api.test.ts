// Drives loadUsage with real Response objects - the same type a real fetch resolves to.
import { describe, expect, it } from "vitest";
import { DAY_PATH, type DayResponses } from "../usage-day";
import { DATA_PATH, type UsagePayload } from "../usage-payload";
import { VERSION_PATH } from "../usage-version";
import {
	loadDayResponses,
	loadUsage,
	loadVersion,
	UsageRequestError,
} from "./api";
import { cacheLatency } from "./lib/latency.fixtures.js";

const PAYLOAD: UsagePayload = {
	days: [],
	toolDays: [],
	previous: { notionalCost: 0, tokens: 0, responses: 0 },
	previousByModel: [],
	rates: [],
	pricedTokens: [],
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
	latency: {
		sources: [],
		byModel: [],
		overall: null,
		buckets: [0, 0, 0, 0, 0, 0, 0],
		byCacheBehavior: cacheLatency(),
	},
	projects: [],
	sessions: [],
	sessionCount: 0,
	breakdown: [],
	sources: [],
	planMonthlyPrice: null,
	skipped: { skipped: 0, total: 1 },
	oldestDays: {},
	timeZone: "UTC",
	reading: { newest: {}, skipped: 0, total: 1 },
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

	it.each(["today", "7d", "30d", "90d", "mtd", "last-month"] as const)(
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

	it("asks for one source's usage by name, after the window", async () => {
		const requested: string[] = [];
		const fetchImpl = async (url: string) => {
			requested.push(url);
			return new Response(JSON.stringify(PAYLOAD));
		};
		await loadUsage(fetchImpl, "7d", "claude");
		await loadUsage(fetchImpl, "mtd", "a&b c");
		await loadUsage(fetchImpl, "7d", null);
		expect(requested).toEqual([
			"/api/usage.json?window=7d&source=claude",
			"/api/usage.json?window=mtd&source=a%26b%20c",
			"/api/usage.json?window=7d",
		]);
	});

	it("asks for a custom range by its two days, then the source", async () => {
		const requested: string[] = [];
		const fetchImpl = async (url: string) => {
			requested.push(url);
			return new Response(JSON.stringify(PAYLOAD));
		};
		const range = { from: "2026-03-01", to: "2026-03-10" };
		await loadUsage(fetchImpl, range);
		await loadUsage(fetchImpl, range, "a&b c");
		expect(requested).toEqual([
			"/api/usage.json?window=custom&from=2026-03-01&to=2026-03-10",
			"/api/usage.json?window=custom&from=2026-03-01&to=2026-03-10&source=a%26b%20c",
		]);
	});

	it("puts a range's days in the query encoded, so nothing in one can add a parameter", async () => {
		const requested: string[] = [];
		await loadUsage(
			async (url) => {
				requested.push(url);
				return new Response(JSON.stringify(PAYLOAD));
			},
			{ from: "2026-03-01&x=1", to: "a b#c" },
		);
		expect(requested).toEqual([
			"/api/usage.json?window=custom&from=2026-03-01%26x%3D1&to=a%20b%23c",
		]);
	});

	it("rejects a 400 with the reason the route gave, and its status", async () => {
		const error = await loadUsage(
			async () =>
				new Response("The end date is before the start date.\n", {
					status: 400,
				}),
			{ from: "2026-03-10", to: "2026-03-01" },
		).catch((e: unknown) => e);
		expect(error).toBeInstanceOf(UsageRequestError);
		expect((error as UsageRequestError).message).toBe(
			"The end date is before the start date.",
		);
		expect((error as UsageRequestError).status).toBe(400);
	});

	it("names a 400 with no reason by its status", async () => {
		await expect(
			loadUsage(async () => new Response("  \n", { status: 400 }), "30d"),
		).rejects.toThrow("couldn't load usage data (HTTP 400)");
	});

	it("rejects on a non-2xx status, naming it", async () => {
		await expect(
			loadUsage(
				async () => new Response("Not found\n", { status: 404 }),
				"30d",
			),
		).rejects.toThrow("couldn't load usage data (HTTP 404)");
	});
});

describe("loadVersion", () => {
	it("fetches the version route, and only that, and returns the newest timestamp per source and the unreadable-database counts", async () => {
		const requested: string[] = [];
		const body = {
			newest: { claude: "2026-03-15T10:00:00.000Z" },
			skipped: 1,
			total: 2,
		};
		const version = await loadVersion(async (url) => {
			requested.push(url);
			return new Response(JSON.stringify(body));
		});
		expect(requested).toEqual([VERSION_PATH]);
		expect(version).toEqual(body);
	});

	it("rejects on a non-2xx status rather than parsing an error page", async () => {
		await expect(
			loadVersion(async () => new Response("Not found\n", { status: 404 })),
		).rejects.toBeInstanceOf(UsageRequestError);
	});
});

describe("loadDayResponses", () => {
	const ANSWER: DayResponses = { day: "2026-03-15", total: 0, responses: [] };

	it("asks the day route for the day, with the source when there is one, and returns the parsed answer", async () => {
		const requested: string[] = [];
		const ask = (day: string, source: string | null) =>
			loadDayResponses(
				async (url) => {
					requested.push(url);
					return new Response(JSON.stringify(ANSWER));
				},
				day,
				source,
			);
		expect(await ask("2026-03-15", null)).toEqual(ANSWER);
		await ask("2026-03-15", "claude");
		await ask("2026-03-15", "a b&c");
		expect(requested).toEqual([
			`${DAY_PATH}?day=2026-03-15`,
			`${DAY_PATH}?day=2026-03-15&source=claude`,
			`${DAY_PATH}?day=2026-03-15&source=a%20b%26c`,
		]);
	});

	it("rejects on a non-2xx status, naming it, rather than parsing an error page", async () => {
		const failure = await loadDayResponses(
			async () => new Response("Not found\n", { status: 404 }),
			"2026-03-15",
			null,
		).catch((error: unknown) => error);
		expect(failure).toBeInstanceOf(UsageRequestError);
		expect((failure as UsageRequestError).status).toBe(404);
		expect((failure as UsageRequestError).message).toContain("HTTP 404");
	});
});
