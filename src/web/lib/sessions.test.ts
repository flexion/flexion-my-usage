import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { SessionTotals } from "../../usage-payload";
import {
	formatStart,
	nextSessionSort,
	type SessionSortKey,
	sessionKey,
	sessionModelRows,
	sortSessions,
} from "./sessions";

// formatStart reads the machine's zone, so each test pins one that observes daylight saving and
// puts the ambient one back (TZ is process-global, which vi.stubEnv saves and restores; the web
// tsconfig has no Node types, so process.env isn't touched directly as aggregate.test.ts does).
// The offset check fails every test if the runner ignores the pin.
beforeEach(() => {
	vi.stubEnv("TZ", "America/New_York");
	// 1 July is summer time in New York: four hours behind UTC.
	expect(new Date(2026, 6, 1, 12).getTimezoneOffset()).toBe(240);
});
afterEach(() => {
	vi.unstubAllEnvs();
});

const session = (over: Partial<SessionTotals> = {}): SessionTotals => ({
	sessionId: "ses_1",
	source: "claude",
	project: "/work/a",
	start: new Date(2026, 8, 19, 9, 5).toISOString(),
	responses: 1,
	tokens: 1,
	notionalCost: 0,
	models: [],
	...over,
});

describe("formatStart", () => {
	it("reads a UTC instant as the reader's local time, not UTC", () => {
		expect(formatStart("2026-09-19T13:05:00.000Z")).toBe("2026-09-19 09:05");
		// Crossing midnight moves the date too, and winter time is five hours behind.
		expect(formatStart("2026-09-19T02:30:00.000Z")).toBe("2026-09-18 22:30");
		expect(formatStart("2026-01-02T03:04:00.000Z")).toBe("2026-01-01 22:04");
	});

	it("reads a start time as the local date and minute, zero-padded", () => {
		expect(formatStart(new Date(2026, 0, 2, 3, 4).toISOString())).toBe(
			"2026-01-02 03:04",
		);
		expect(formatStart(new Date(2026, 11, 31, 23, 59).toISOString())).toBe(
			"2026-12-31 23:59",
		);
	});
});

describe("sessionKey", () => {
	it("tells apart one session id from two sources", () => {
		expect(sessionKey(session())).not.toBe(
			sessionKey(session({ source: "codex" })),
		);
		expect(sessionKey(session())).toBe(sessionKey(session()));
	});
});

describe("sessionModelRows", () => {
	it("keys each model like the rest of the page so the page's labeler can name it", () => {
		const rows = sessionModelRows(
			session({
				models: [
					{
						provider: "anthropic",
						model: "opus",
						responses: 2,
						tokens: 30,
						unpricedTokens: 5,
						notionalCost: 1.5,
					},
				],
			}),
		);
		expect(rows).toEqual([
			{
				key: "anthropic/opus",
				provider: "anthropic",
				model: "opus",
				responses: 2,
				tokens: 30,
				unpricedTokens: 5,
				notionalCost: 1.5,
			},
		]);
	});
});

// Five sessions in the order the data route sends them, costliest first. Every column ranks them
// differently, and none is another's reverse; s3 and s5 start at the same moment, s2 and s5 share
// a project and 100 tokens, s3 and s4 share 20 responses, and the costliest, s1, is the oldest.
const day = (d: number, hour = 9) => new Date(2026, 8, d, hour).toISOString();
const RANKED: SessionTotals[] = [
	session({
		sessionId: "s1",
		source: "codex",
		project: "/w/zed/app",
		start: day(1),
		responses: 10,
		tokens: 500,
		notionalCost: 50,
	}),
	session({
		sessionId: "s2",
		source: "claude",
		project: "/w/a/lib",
		start: day(20),
		responses: 30,
		tokens: 100,
		notionalCost: 40,
	}),
	session({
		sessionId: "s3",
		source: "opencode",
		project: "/z/b/mid",
		start: day(15),
		responses: 20,
		tokens: 900,
		notionalCost: 30,
	}),
	session({
		sessionId: "s4",
		source: "claude",
		project: "unknown",
		start: day(5),
		responses: 20,
		tokens: 300,
		notionalCost: 20,
	}),
	session({
		sessionId: "s5",
		source: "codex",
		project: "/w/a/lib",
		start: day(15),
		responses: 5,
		tokens: 100,
		notionalCost: 10,
	}),
];

const order = (rows: SessionTotals[]) => rows.map((row) => row.sessionId);

describe("nextSessionSort", () => {
	it.each([
		["start", "desc"],
		["source", "asc"],
		["project", "asc"],
		["responses", "desc"],
		["tokens", "desc"],
		["notionalCost", "desc"],
	] as const)(
		"runs %s %s on the first press: newest first, A to Z for text, largest first for figures",
		(key, direction) => {
			expect(nextSessionSort(null, key)).toEqual({ key, direction });
		},
	);

	it("reverses on the next press of the same column, and starts another over", () => {
		expect(
			nextSessionSort({ key: "start", direction: "desc" }, "start"),
		).toEqual({ key: "start", direction: "asc" });
		expect(
			nextSessionSort({ key: "project", direction: "asc" }, "project"),
		).toEqual({ key: "project", direction: "desc" });
		expect(
			nextSessionSort({ key: "start", direction: "asc" }, "source"),
		).toEqual({ key: "source", direction: "asc" });
		expect(
			nextSessionSort({ key: "project", direction: "desc" }, "tokens"),
		).toEqual({ key: "tokens", direction: "desc" });
	});
});

describe("sortSessions", () => {
	it("keeps the costliest-first order, as a copy, when there is no sort", () => {
		const out = sortSessions(RANKED, null);
		expect(order(out)).toEqual(["s1", "s2", "s3", "s4", "s5"]);
		expect(out).not.toBe(RANKED);
	});

	it.each([
		// Start: newest first; s3 and s5 started together, so the costlier s3 stays ahead.
		["start", "desc", ["s2", "s3", "s5", "s4", "s1"]],
		["start", "asc", ["s1", "s4", "s3", "s5", "s2"]],
		// Source, by the name the table shows (Claude Code, Codex, opencode).
		["source", "asc", ["s2", "s4", "s1", "s5", "s3"]],
		["source", "desc", ["s3", "s1", "s5", "s2", "s4"]],
		// Project, by its two-segment label (a/lib, b/mid, unknown, zed/app), not its full path.
		["project", "asc", ["s2", "s5", "s3", "s4", "s1"]],
		["project", "desc", ["s1", "s4", "s3", "s2", "s5"]],
		["responses", "desc", ["s2", "s3", "s4", "s1", "s5"]],
		["responses", "asc", ["s5", "s1", "s3", "s4", "s2"]],
		["tokens", "desc", ["s3", "s1", "s4", "s2", "s5"]],
		["tokens", "asc", ["s2", "s5", "s4", "s1", "s3"]],
		["notionalCost", "desc", ["s1", "s2", "s3", "s4", "s5"]],
		["notionalCost", "asc", ["s5", "s4", "s3", "s2", "s1"]],
	] as const)(
		"sorts by %s %s, ties staying costliest first",
		(key, direction, expected) => {
			expect(order(sortSessions(RANKED, { key, direction }))).toEqual(expected);
		},
	);

	it("puts the costliest session last when sorted by Start, as it is the oldest", () => {
		const out = sortSessions(RANKED, { key: "start", direction: "desc" });
		expect(out.at(-1)?.sessionId).toBe("s1");
		expect(RANKED[0]?.sessionId).toBe("s1");
	});

	it.each([
		"start",
		"source",
		"project",
		"responses",
		"tokens",
		"notionalCost",
	] as const satisfies SessionSortKey[])(
		"returns the same sessions with the same figures when sorted by %s",
		(key) => {
			const before = structuredClone(RANKED);
			for (const direction of ["asc", "desc"] as const) {
				const out = sortSessions(RANKED, { key, direction });
				expect(order(out).sort()).toEqual(["s1", "s2", "s3", "s4", "s5"]);
				for (const row of out) {
					expect(row).toEqual(
						before.find((b) => b.sessionId === row.sessionId),
					);
				}
			}
			expect(RANKED).toEqual(before);
		},
	);

	it("sorts no sessions to none", () => {
		expect(sortSessions([], { key: "tokens", direction: "asc" })).toEqual([]);
	});
});
