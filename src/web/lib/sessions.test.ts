import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { SessionTotals } from "../../usage-payload";
import {
	formatLength,
	formatSpan,
	formatStart,
	nextSessionSort,
	sessionButtonNames,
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
	end: new Date(2026, 8, 19, 9, 5).toISOString(),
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

describe("formatLength (myusage-gow.79)", () => {
	const SECOND = 1_000;
	const MINUTE = 60 * SECOND;
	const HOUR = 60 * MINUTE;

	it("says 'under a minute' for a session shorter than one", () => {
		expect(formatLength(45 * SECOND)).toBe("under a minute");
		expect(formatLength(0)).toBe("under a minute");
		expect(formatLength(MINUTE - 1)).toBe("under a minute");
	});

	it("says minutes alone below an hour", () => {
		expect(formatLength(27 * MINUTE)).toBe("27 min");
		expect(formatLength(MINUTE)).toBe("1 min");
		// Whole minutes, the seconds dropped.
		expect(formatLength(27 * MINUTE + 59 * SECOND)).toBe("27 min");
		expect(formatLength(HOUR - 1)).toBe("59 min");
	});

	it("says hours and minutes from one hour up, the minutes kept even at zero", () => {
		expect(formatLength(2 * HOUR + 27 * MINUTE)).toBe("2 h 27 min");
		expect(formatLength(HOUR)).toBe("1 h 0 min");
		expect(formatLength(26 * HOUR)).toBe("26 h 0 min");
		// Past a day the hours keep counting: there is no day unit.
		expect(formatLength(50 * HOUR + 5 * MINUTE)).toBe("50 h 5 min");
	});
});

describe("formatSpan (myusage-gow.79)", () => {
	// The file pins America/New_York, four hours behind UTC in September.
	it("gives the end's time alone when its local day is the start's, though the UTC days differ", () => {
		// 19:00 to 21:00 EDT on the 19th is 23:00Z on the 19th to 01:00Z on the 20th.
		expect(formatSpan("2026-09-19T23:00:00Z", "2026-09-20T01:00:00Z")).toBe(
			"2026-09-19 19:00 to 21:00 (2 h 0 min)",
		);
	});

	it("gives the end its date when its local day is not the start's, though the UTC day is the same", () => {
		// 23:10 on the 19th to 01:40 on the 20th EDT is 03:10Z to 05:40Z, both on the 20th.
		expect(formatSpan("2026-09-20T03:10:00Z", "2026-09-20T05:40:00Z")).toBe(
			"2026-09-19 23:10 to 2026-09-20 01:40 (2 h 30 min)",
		);
	});

	it("takes the length from the exact instants, not from the minutes shown", () => {
		// 09:05:50 to 09:06:10 reads as one minute apart, and ran 20 seconds.
		expect(formatSpan("2026-09-19T13:05:50Z", "2026-09-19T13:06:10Z")).toBe(
			"2026-09-19 09:05 to 09:06 (under a minute)",
		);
	});

	it("reads an end equal to the start as the same minute, under a minute", () => {
		expect(formatSpan("2026-09-19T13:05:00Z", "2026-09-19T13:05:00Z")).toBe(
			"2026-09-19 09:05 to 09:05 (under a minute)",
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

	it("lengthens the id past 8 characters when two ids share their first 8", () => {
		// Time-ordered ids (Codex's UUIDv7, opencode's) share their leading characters.
		const a = claude({ sessionId: "aaaa1111-0001-7000-x" });
		const b = claude({ sessionId: "aaaa1111-0002-7000-x" });
		const names = sessionButtonNames([a, b]);
		expect(nameOf(names, a)).toBe(
			"2026-03-04 09:15, Claude Code, code/app, aaaa1111-0001, show session details",
		);
		expect(nameOf(names, b)).toBe(
			"2026-03-04 09:15, Claude Code, code/app, aaaa1111-0002, show session details",
		);
		expect(nameOf(names, a)).not.toBe(nameOf(names, b));
	});

	it("gives a group of three the one length that parts them all, and no more", () => {
		const a = claude({ sessionId: "aaaa1111-0001-7000-x" });
		const b = claude({ sessionId: "aaaa1111-0002-7000-x" });
		const c = claude({ sessionId: "cccc3333-0001-7000-x" });
		const names = sessionButtonNames([a, b, c]);
		expect(nameOf(names, a)).toContain(", aaaa1111-0001, ");
		expect(nameOf(names, b)).toContain(", aaaa1111-0002, ");
		expect(nameOf(names, c)).toContain(", cccc3333-0001, ");
		expect(new Set(names.values()).size).toBe(3);
	});

	it("sizes each group of clashing rows by itself", () => {
		const a = claude({ sessionId: "aaaa1111-0001-7000-x" });
		const b = claude({ sessionId: "aaaa1111-0002-7000-x" });
		const other = claude({
			sessionId: "dddd4444-0001-7000-x",
			project: "/x/y/z",
		});
		const twin = claude({
			sessionId: "eeee5555-0001-7000-x",
			project: "/x/y/z",
		});
		const names = sessionButtonNames([a, b, other, twin]);
		expect(nameOf(names, other)).toContain(", dddd4444, ");
		expect(nameOf(names, twin)).toContain(", eeee5555, ");
		expect(nameOf(names, a)).toContain(", aaaa1111-0001, ");
	});

	it("tells an id that starts another apart by one more character, and uses the whole of two equal ids, without throwing", () => {
		const short = claude({ sessionId: "abcdefgh" });
		const long = claude({ sessionId: "abcdefghij" });
		const names = sessionButtonNames([short, long]);
		expect(nameOf(names, short)).not.toBe(nameOf(names, long));
		expect(nameOf(names, short)).toContain(", abcdefgh, ");
		expect(nameOf(names, long)).toContain(", abcdefghi, ");

		const one = claude({ sessionId: "same-same-same" });
		const same = claude({
			sessionId: "same-same-same",
			project: "/z/code/app",
		});
		const both = sessionButtonNames([one, same]);
		expect(nameOf(both, one)).toContain(", same-same-same, ");
		expect(nameOf(both, same)).toContain(", same-same-same, ");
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
