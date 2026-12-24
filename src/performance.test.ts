// The server's performance budget (myusage-gow.29): a year of heavy usage - 2,000 responses a day
// for 365 days across opencode, Claude Code and Codex and fifteen models, 730,000 rows - must be
// aggregated and answered in under a second on CI hardware. The rows go through the real runCli
// and the real data route (`reply`), so what is timed is what a browser's request waits on: every
// section's aggregation, the previous-window comparison, the JSON, the body. Only the scan and the
// price table are stood in for (the fixture's rows arrive already priced). The page's half of the
// budget is src/web/App.performance.test.tsx.
import { beforeAll, describe, expect, it, vi } from "vitest";
import { runCli } from "./cli.js";
import {
	HEAVY_DAYS,
	HEAVY_MODELS,
	HEAVY_ROW_COUNT,
	heavyYearRows,
} from "./heavy-year.fixtures.js";
import type { PricedRow } from "./pricing.js";
import { DATA_PATH, reply, type Site } from "./server.js";
import type { UsagePayload } from "./usage-payload.js";

/** The longest the data route may take to answer one request on a year of heavy usage. */
const SERVER_BUDGET_MS = 1_000;

// 730,000 generated rows are the slow part of setup, not of what is measured.
vi.setConfig({ testTimeout: 60_000, hookTimeout: 60_000 });

/** Noon on the year's last day: the fixture's rows end on this day. */
const NOW = new Date(2026, 5, 15, 12);
const YEAR = "window=custom&from=2025-06-16&to=2026-06-15";

let site: Site;

beforeAll(async () => {
	const rows: PricedRow[] = heavyYearRows(NOW);
	expect(rows).toHaveLength(HEAVY_ROW_COUNT);
	await runCli([], {
		nodeVersion: "26.13.0",
		readPackageJson: async () => "{}",
		discover: async () => [{ source: "opencode", path: "memory" }],
		read: async () => rows,
		price: async (read) => read as PricedRow[],
		priceAgain: async (read) => read as PricedRow[],
		loadAssets: async () => new Map(),
		serve: async (served) => {
			site = served;
			return {
				url: "http://127.0.0.1:0/",
				port: 0,
				close: async () => {},
				closed: new Promise(() => {}),
			};
		},
		openBrowser: async () => {},
		now: () => NOW,
		stdout: () => {},
		stderr: () => {},
	});
});

/** One request to the data route, how long it took, and what it answered. */
async function request(
	search: string,
): Promise<{ ms: number; payload: UsagePayload }> {
	const started = performance.now();
	const answer = await reply(
		"GET",
		`${DATA_PATH}?${search}`,
		"127.0.0.1",
		site,
	);
	const ms = performance.now() - started;
	expect(answer.status).toBe(200);
	return { ms, payload: JSON.parse(answer.body.toString()) as UsagePayload };
}

describe("the data route on a year of heavy usage", () => {
	// Each request is the first of its kind, in a process that has answered nothing before it: the
	// figure a reader waits on when they open the page, not a warmed-up average.
	it(`answers the whole year in under ${SERVER_BUDGET_MS} ms`, async () => {
		const { ms, payload } = await request(YEAR);
		// The year was really aggregated, not skipped for speed.
		expect(payload.days).toHaveLength(HEAVY_DAYS);
		expect(payload.days.reduce((n, day) => n + day.responses, 0)).toBe(
			HEAVY_ROW_COUNT,
		);
		expect(payload.sources).toEqual(["opencode", "claude", "codex"]);
		const models = new Set(
			payload.days.flatMap((day) => Object.keys(day.byModel)),
		);
		expect(models.size).toBe(HEAVY_MODELS.length);
		expect(payload.sessions.length).toBeGreaterThan(0);
		expect(payload.breakdown.length).toBeGreaterThan(HEAVY_DAYS);
		expect(ms).toBeLessThan(SERVER_BUDGET_MS);
	});

	it(`answers one source's year in under ${SERVER_BUDGET_MS} ms`, async () => {
		const { ms, payload } = await request(`${YEAR}&source=claude`);
		expect(payload.days.reduce((n, day) => n + day.responses, 0)).toBe(
			HEAVY_ROW_COUNT * 0.4,
		);
		expect(ms).toBeLessThan(SERVER_BUDGET_MS);
	});

	it(`answers the default 30 days from the same year in under ${SERVER_BUDGET_MS} ms`, async () => {
		const { ms, payload } = await request("window=30d");
		expect(payload.days).toHaveLength(30);
		expect(payload.days.reduce((n, day) => n + day.responses, 0)).toBe(
			30 * 2_000,
		);
		// The 30 days before them hold usage too, for the tiles' change badges.
		expect(payload.previous.responses).toBe(30 * 2_000);
		expect(ms).toBeLessThan(SERVER_BUDGET_MS);
	});
});
