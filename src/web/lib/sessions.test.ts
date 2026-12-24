import { describe, expect, it } from "vitest";
import type { SessionTotals } from "../../usage-payload";
import { formatStart, sessionKey, sessionModelRows } from "./sessions";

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
