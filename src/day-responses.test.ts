// The day route's selection (myusage-gow.32), specified with plain rows. Fixtures are LOCAL
// wall-clock times in New York, where the two daylight-saving days are 23 and 25 hours long and
// local days differ from UTC days for most of the day, so a selection that used UTC days (or
// 24-hour arithmetic) fails here instead of passing on a UTC runner.
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { tabulate } from "./aggregate.js";
import { dayFromSearch, selectDayResponses } from "./day-responses.js";
import type { PricedRow } from "./pricing.js";
import { MAX_DAY_RESPONSES } from "./usage-day.js";

let ambientTz: string | undefined;
beforeEach(() => {
	ambientTz = process.env.TZ;
	process.env.TZ = "America/New_York";
	// 1 July is summer time in New York: four hours behind UTC.
	expect(new Date(2026, 6, 1, 12).getTimezoneOffset()).toBe(240);
});
afterEach(() => {
	if (ambientTz === undefined) delete process.env.TZ;
	else process.env.TZ = ambientTz;
});

/** A local wall-clock time; `month` is 1-based. */
function at(
	month: number,
	day: number,
	hour: number,
	minute = 0,
	second = 0,
): Date {
	return new Date(2026, month - 1, day, hour, minute, second);
}

let counter = 0;
function row(timestamp: Date, extra: Partial<PricedRow> = {}): PricedRow {
	counter += 1;
	return {
		source: "claude",
		provider: "anthropic",
		model: "claude-sonnet-4-5",
		timestamp,
		sessionId: "s1",
		messageId: `m${counter}`,
		tokens: {
			input: 10,
			output: 20,
			reasoning: 0,
			cacheRead: 5,
			cacheWrite: 7,
		},
		notionalCost: 0.5,
		unpriced: false,
		rateCard: {
			provider: "anthropic",
			model: "claude-sonnet-4-5",
			rates: null,
			tableKey: null,
			listPrice: false,
			overridden: false,
		},
		...extra,
	};
}

const times = (rows: PricedRow[], day: string, source: string | null = null) =>
	selectDayResponses(tabulate(rows), day, source).responses.map((r) => r.time);

describe("dayFromSearch", () => {
	it("reads a real day", () => {
		expect(dayFromSearch("?day=2026-03-08&source=claude")).toEqual({
			ok: true,
			day: "2026-03-08",
		});
	});

	it.each([
		"",
		"?day=",
		"?day=2026-02-30",
		"?day=2026-3-1",
		"?day=yesterday",
		"?window=30d",
	])("refuses %j with the reason", (search) => {
		expect(dayFromSearch(search)).toEqual({
			ok: false,
			message: "The day must be a real day, written YYYY-MM-DD.",
		});
	});
});

describe("selectDayResponses", () => {
	it("keeps only that local calendar day, one second either side of midnight", () => {
		const rows = [
			row(at(6, 9, 23, 59, 59)),
			row(at(6, 10, 0, 0, 0)),
			row(at(6, 10, 23, 59, 59)),
			row(at(6, 11, 0, 0, 0)),
		];
		expect(times(rows, "2026-06-10")).toEqual([
			at(6, 10, 23, 59, 59).toISOString(),
			at(6, 10, 0, 0, 0).toISOString(),
		]);
		expect(selectDayResponses(tabulate(rows), "2026-06-10", null).total).toBe(
			2,
		);
	});

	it("holds a local day, not a UTC day", () => {
		// 21:00 in New York on 10 June is 01:00 UTC on the 11th.
		const late = row(at(6, 10, 21));
		expect(times([late], "2026-06-10")).toEqual([late.timestamp.toISOString()]);
		expect(times([late], "2026-06-11")).toEqual([]);
	});

	it("holds a local day east of UTC too: 00:30 in Tokyo is still the day before in UTC", () => {
		process.env.TZ = "Asia/Tokyo";
		// 00:30 on 10 June in Tokyo is 15:30 UTC on the 9th.
		const early = row(at(6, 10, 0, 30));
		expect(times([early], "2026-06-10")).toEqual([
			early.timestamp.toISOString(),
		]);
		expect(times([early], "2026-06-09")).toEqual([]);
	});

	it("takes the whole of a 23-hour day (spring forward) and nothing of its neighbours", () => {
		// 8 March 2026: 02:00 does not exist; the day runs 00:00 to 23:59:59 in 23 hours.
		expect(at(3, 9, 0).getTime() - at(3, 8, 0).getTime()).toBe(23 * 3_600_000);
		const rows = [
			row(at(3, 7, 23, 59, 59)),
			row(at(3, 8, 0, 0, 0)),
			row(at(3, 8, 12)),
			row(at(3, 8, 23, 59, 59)),
			row(at(3, 9, 0, 0, 0)),
		];
		expect(times(rows, "2026-03-08")).toEqual([
			at(3, 8, 23, 59, 59).toISOString(),
			at(3, 8, 12).toISOString(),
			at(3, 8, 0, 0, 0).toISOString(),
		]);
	});

	it("takes the whole of a 25-hour day (fall back), both 01:00 hours of it", () => {
		// 1 November 2026: 01:00-02:00 happens twice.
		expect(at(11, 2, 0).getTime() - at(11, 1, 0).getTime()).toBe(
			25 * 3_600_000,
		);
		const firstOne = new Date(at(11, 1, 0).getTime() + 1 * 3_600_000 + 30_000);
		const secondOne = new Date(at(11, 1, 0).getTime() + 2 * 3_600_000 + 30_000);
		const rows = [
			row(at(10, 31, 23, 59, 59)),
			row(at(11, 1, 0, 0, 0)),
			row(firstOne),
			row(secondOne),
			row(at(11, 1, 23, 59, 59)),
			row(at(11, 2, 0, 0, 0)),
		];
		expect(times(rows, "2026-11-01")).toEqual([
			at(11, 1, 23, 59, 59).toISOString(),
			secondOne.toISOString(),
			firstOne.toISOString(),
			at(11, 1, 0, 0, 0).toISOString(),
		]);
	});

	it("lists newest first whatever order the rows come in, ties in the order read", () => {
		const a = row(at(6, 10, 9), { messageId: "a", model: "a" });
		const b = row(at(6, 10, 15), { messageId: "b", model: "b" });
		const c = row(at(6, 10, 12), { messageId: "c", model: "c" });
		const d = row(at(6, 10, 12), { messageId: "d", model: "d" });
		const models = selectDayResponses(
			tabulate([a, b, c, d]),
			"2026-06-10",
			null,
		).responses.map((r) => r.model);
		expect(models).toEqual(["b", "c", "d", "a"]);
	});

	it("follows the source filter, and counts only that source's responses", () => {
		const rows = [
			row(at(6, 10, 9), { source: "claude" }),
			row(at(6, 10, 10), { source: "codex" }),
			row(at(6, 10, 11), { source: "claude" }),
		];
		const answer = selectDayResponses(tabulate(rows), "2026-06-10", "claude");
		expect(answer.total).toBe(2);
		expect(answer.responses.map((r) => r.source)).toEqual(["claude", "claude"]);
		expect(
			selectDayResponses(tabulate(rows), "2026-06-10", "nothing-read"),
		).toEqual({ day: "2026-06-10", total: 0, responses: [] });
		expect(selectDayResponses(tabulate(rows), "2026-06-10", null).total).toBe(
			3,
		);
	});

	it("lists at most the newest 500 and says how many there were", () => {
		const rows = Array.from({ length: MAX_DAY_RESPONSES + 3 }, (_, n) =>
			row(at(6, 10, 0, 0, n), { messageId: `r${n}` }),
		);
		const answer = selectDayResponses(tabulate(rows), "2026-06-10", null);
		expect(answer.total).toBe(MAX_DAY_RESPONSES + 3);
		expect(answer.responses).toHaveLength(MAX_DAY_RESPONSES);
		// Newest first: the three oldest are the ones left out.
		expect(answer.responses[0]?.time).toBe(
			at(6, 10, 0, 0, MAX_DAY_RESPONSES + 2).toISOString(),
		);
		expect(answer.responses.at(-1)?.time).toBe(
			at(6, 10, 0, 0, 3).toISOString(),
		);
	});

	it("flags an unpriced response as no cost, not 0", () => {
		const rows = [
			row(at(6, 10, 9), { unpriced: true, notionalCost: 0 }),
			row(at(6, 10, 8), { notionalCost: 0 }),
		];
		expect(
			selectDayResponses(tabulate(rows), "2026-06-10", null).responses.map(
				(r) => r.cost,
			),
		).toEqual([null, 0]);
	});

	it("tells a source that does not read tool calls (null) from one that saw none (0)", () => {
		const rows = [
			row(at(6, 10, 9)),
			row(at(6, 10, 10), { toolsReported: true }),
			row(at(6, 10, 11), { toolsReported: true, toolCalls: ["Read", "Read"] }),
		];
		expect(
			selectDayResponses(tabulate(rows), "2026-06-10", null).responses.map(
				(r) => r.tools,
			),
		).toEqual([2, 0, null]);
	});

	it("sends each response's stop reason, null for a source that reports none and for a value that is not a lowercase word", () => {
		const rows = [
			row(at(6, 10, 9), { stopReason: "tool_use" }),
			row(at(6, 10, 10), { source: "codex" }),
			row(at(6, 10, 11), { source: "opencode" }),
			row(at(6, 10, 12), { stopReason: "Not A Word" }),
			row(at(6, 10, 13), { stopReason: "a".repeat(33) }),
			row(at(6, 10, 14), { stopReason: "max_tokens" }),
		];
		expect(
			selectDayResponses(tabulate(rows), "2026-06-10", null).responses.map(
				(r) => [r.source, r.stopReason],
			),
		).toEqual([
			["claude", "max_tokens"],
			["claude", null],
			["claude", null],
			["opencode", null],
			["codex", null],
			["claude", "tool_use"],
		]);
	});

	it("leaves the response time null when the source reports none", () => {
		const rows = [row(at(6, 10, 9)), row(at(6, 10, 10), { durationMs: 2_500 })];
		expect(
			selectDayResponses(tabulate(rows), "2026-06-10", null).responses.map(
				(r) => r.responseMs,
			),
		).toEqual([2_500, null]);
	});

	it("carries each response's own tokens and nothing else of the row", () => {
		const secret = row(at(6, 10, 9), {
			provider: "p",
			model: "m",
			project: "/home/me/secret-project",
			sessionId: "secret-session",
			skill: "secret-skill",
			tokens: {
				input: 1,
				output: 2,
				reasoning: 3,
				cacheRead: 4,
				cacheWrite: 5,
			},
			notionalCost: 1.25,
			durationMs: 900,
		});
		const [only] = selectDayResponses(
			tabulate([secret]),
			"2026-06-10",
			null,
		).responses;
		expect(only).toEqual({
			time: secret.timestamp.toISOString(),
			source: "claude",
			provider: "p",
			model: "m",
			input: 1,
			output: 2,
			reasoning: 3,
			cacheRead: 4,
			cacheWrite: 5,
			cost: 1.25,
			tools: null,
			stopReason: null,
			responseMs: 900,
		});
	});

	it("passes over a row whose timestamp is not a time", () => {
		const rows = [row(new Date(Number.NaN)), row(at(6, 10, 9))];
		expect(selectDayResponses(tabulate(rows), "2026-06-10", null).total).toBe(
			1,
		);
	});

	it("answers an empty day", () => {
		expect(selectDayResponses(tabulate([]), "2026-06-10", null)).toEqual({
			day: "2026-06-10",
			total: 0,
			responses: [],
		});
	});
});
