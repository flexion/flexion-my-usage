import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { SessionTotals } from "../../usage-payload";
import {
	formatStart,
	nextSessionSort,
	sessionKey,
	sessionModelRows,
	sortSessions,
} from "./sessions";
import { SORTABLE_SESSIONS } from "./sessions.fixtures.js";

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

const RANKED = SORTABLE_SESSIONS;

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
});

describe("sortSessions", () => {
	it("keeps the costliest-first order, as a copy, when there is no sort", () => {
		const out = sortSessions(RANKED, null);
		expect(order(out)).toEqual(["s1", "s2", "s3", "s4", "a5"]);
		expect(out).not.toBe(RANKED);
	});

	it.each([
		// Start: newest first; s3 and a5 started together, so the costlier s3 stays ahead.
		["start", "desc", ["s2", "s3", "a5", "s4", "s1"]],
		["start", "asc", ["s1", "s4", "s3", "a5", "s2"]],
		// Source, by the name the table shows (Claude Code, Codex, opencode).
		["source", "asc", ["s2", "s4", "s1", "a5", "s3"]],
		["source", "desc", ["s3", "s1", "a5", "s2", "s4"]],
		// Project, by its two-segment label (a/lib, b/mid, unknown, zed/app), not its full path.
		["project", "asc", ["s2", "a5", "s3", "s4", "s1"]],
		["project", "desc", ["s1", "s4", "s3", "s2", "a5"]],
		["responses", "desc", ["s2", "s3", "s4", "s1", "a5"]],
		["responses", "asc", ["a5", "s1", "s3", "s4", "s2"]],
		["tokens", "desc", ["s3", "s1", "s4", "s2", "a5"]],
		["tokens", "asc", ["s2", "a5", "s4", "s1", "s3"]],
		["notionalCost", "desc", ["s1", "s2", "s3", "s4", "a5"]],
		["notionalCost", "asc", ["a5", "s4", "s3", "s2", "s1"]],
	] as const)(
		"sorts by %s %s, ties staying costliest first",
		(key, direction, expected) => {
			expect(order(sortSessions(RANKED, { key, direction }))).toEqual(expected);
		},
	);
});
