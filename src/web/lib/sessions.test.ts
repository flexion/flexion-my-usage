import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { SessionTotals } from "../../usage-payload";
import { formatStart, sessionKey, sessionModelRows } from "./sessions";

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
