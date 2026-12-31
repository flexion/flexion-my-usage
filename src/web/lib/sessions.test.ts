import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { SessionTotals } from "../../usage-payload";
import {
	formatStart,
	sessionButtonNames,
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

describe("sessionButtonNames", () => {
	const claude = (over: Partial<SessionTotals> = {}) =>
		session({
			source: "claude",
			project: "/home/me/code/app",
			start: new Date(2026, 2, 4, 9, 15).toISOString(),
			...over,
		});
	const nameOf = (
		names: ReadonlyMap<string, string>,
		one: SessionTotals,
	): string | undefined => names.get(sessionKey(one));

	it("names a session by its start, source name, project label and what the button does", () => {
		const only = claude({ sessionId: "aaaa1111-0000" });
		expect(nameOf(sessionButtonNames([only]), only)).toBe(
			"2026-03-04 09:15, Claude Code, code/app, show session details",
		);
	});

	it("tells two sessions of one minute, source and folder apart by the first 8 characters of each id", () => {
		const a = claude({ sessionId: "aaaa1111-0000" });
		const b = claude({
			sessionId: "bbbb2222-0000",
			// The same minute, though not the same second.
			start: new Date(2026, 2, 4, 9, 15, 40).toISOString(),
		});
		const names = sessionButtonNames([a, b]);
		expect(nameOf(names, a)).toBe(
			"2026-03-04 09:15, Claude Code, code/app, aaaa1111, show session details",
		);
		expect(nameOf(names, b)).toBe(
			"2026-03-04 09:15, Claude Code, code/app, bbbb2222, show session details",
		);
	});

	it("puts an id only on the rows whose name would repeat", () => {
		const a = claude({ sessionId: "aaaa1111-0000" });
		const b = claude({ sessionId: "bbbb2222-0000" });
		const apart = claude({
			sessionId: "cccc3333-0000",
			start: new Date(2026, 2, 4, 9, 16).toISOString(),
		});
		const names = sessionButtonNames([a, apart, b]);
		expect(nameOf(names, apart)).toBe(
			"2026-03-04 09:16, Claude Code, code/app, show session details",
		);
		expect(nameOf(names, a)).toContain("aaaa1111");
		expect(nameOf(names, b)).toContain("bbbb2222");
	});

	it("needs no id where the source, the folder or the minute differs", () => {
		const base = claude({ sessionId: "aaaa1111-0000" });
		const others = [
			claude({ sessionId: "bbbb2222-0000", source: "codex" }),
			claude({ sessionId: "cccc3333-0000", project: "/home/me/code/other" }),
			claude({
				sessionId: "dddd4444-0000",
				start: new Date(2026, 2, 4, 9, 16).toISOString(),
			}),
		];
		const names = sessionButtonNames([base, ...others]);
		for (const one of [base, ...others]) {
			expect(nameOf(names, one)).not.toMatch(/[a-d]{4}\d{4}/);
		}
		expect(new Set(names.values()).size).toBe(4);
	});

	it("keeps two sources' sessions with one id apart, and names a project by its label", () => {
		// Two folders under different parents share a label, so the names clash and the ids tell them apart.
		const a = claude({ sessionId: "same0000-a", project: "/x/code/app" });
		const b = claude({ sessionId: "diff1111-b", project: "/y/code/app" });
		const twin = claude({ sessionId: "same0000-a", source: "codex" });
		const names = sessionButtonNames([a, b, twin]);
		expect(nameOf(names, a)).toBe(
			"2026-03-04 09:15, Claude Code, code/app, same0000, show session details",
		);
		expect(nameOf(names, b)).toBe(
			"2026-03-04 09:15, Claude Code, code/app, diff1111, show session details",
		);
		expect(nameOf(names, twin)).toBe(
			"2026-03-04 09:15, Codex, code/app, show session details",
		);
	});

	it("names no session when there are none", () => {
		expect(sessionButtonNames([]).size).toBe(0);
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
