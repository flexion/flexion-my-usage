import { afterEach, beforeEach, describe, expect, it } from "vitest";
import {
	checkRange,
	DEFAULT_WINDOW,
	MAX_RANGE_DAYS,
	parseWindow,
	previousRange,
	previousWindowEnd,
	rangeSearch,
	selectionFromSearch,
	selectionLabel,
	windowDayCount,
	windowFromSearch,
	windowSearch,
	windowSpan,
} from "./usage-window.js";

describe("parseWindow", () => {
	it.each([
		["7d", "7d"],
		["30d", "30d"],
		["90d", "90d"],
		["mtd", "mtd"],
	])("%s is a real window", (value, expected) => {
		expect(parseWindow(value)).toBe(expected);
	});

	it.each([
		[null],
		[undefined],
		[""],
		["14d"],
		["7D"],
		["0d"],
		["-7d"],
		["constructor"],
		["__proto__"],
		["7d "],
	])("%j falls back to the default", (value) => {
		expect(parseWindow(value)).toBe(DEFAULT_WINDOW);
	});
});

describe("windowDayCount", () => {
	// Pinned to a zone that is behind UTC in winter, so a count taken from UTC dates instead of
	// local ones disagrees with the local calendar for the late-evening case below (on a UTC runner
	// the two would coincide). Same guard as aggregate.test.ts: a runner that ignores TZ fails here
	// instead of passing vacuously.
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

	// A function, not a value: built inside each test, after beforeEach has set TZ.
	const midMonth = () => new Date(2026, 2, 15, 12);

	it("rolling windows are their own length, whatever the date", () => {
		expect(windowDayCount("7d", midMonth())).toBe(7);
		expect(windowDayCount("30d", midMonth())).toBe(30);
		expect(windowDayCount("90d", midMonth())).toBe(90);
	});

	it("month to date counts the local calendar days from the 1st through today", () => {
		expect(windowDayCount("mtd", midMonth())).toBe(15);
		// Just after local midnight on the 1st: one day, however the instant reads in UTC.
		expect(windowDayCount("mtd", new Date(2026, 2, 1, 0, 5))).toBe(1);
		// 20:00 on 28 February in New York is already 1 March in UTC.
		expect(windowDayCount("mtd", new Date(2026, 1, 28, 20))).toBe(28);
		// 23:55 on 31 January in New York is already 1 February in UTC.
		expect(windowDayCount("mtd", new Date(2026, 0, 31, 23, 55))).toBe(31);
	});
});

describe("windowFromSearch", () => {
	it("reads the window query parameter, ignoring the rest", () => {
		expect(windowFromSearch("?window=7d")).toBe("7d");
		expect(windowFromSearch("?a=1&window=mtd&b=2")).toBe("mtd");
	});

	it("falls back to the default when it is missing or invalid", () => {
		expect(windowFromSearch("")).toBe(DEFAULT_WINDOW);
		expect(windowFromSearch("?other=7d")).toBe(DEFAULT_WINDOW);
		expect(windowFromSearch("?window=bogus")).toBe(DEFAULT_WINDOW);
		expect(windowFromSearch("?window=")).toBe(DEFAULT_WINDOW);
	});

	it("takes the first of a repeated parameter, falling back if that one is invalid", () => {
		expect(windowFromSearch("?window=7d&window=90d")).toBe("7d");
		expect(windowFromSearch("?window=bogus&window=7d")).toBe(DEFAULT_WINDOW);
	});
});

describe("windowSearch", () => {
	it("sets the window, keeping other parameters", () => {
		expect(windowSearch("", "7d")).toBe("?window=7d");
		expect(windowSearch("?a=1", "90d")).toBe("?a=1&window=90d");
		expect(windowSearch("?window=7d&a=1", "mtd")).toBe("?window=mtd&a=1");
	});

	it("drops the parameter for the default window, so the URL stays clean", () => {
		expect(windowSearch("?window=7d", DEFAULT_WINDOW)).toBe("");
		expect(windowSearch("?window=7d&a=1", DEFAULT_WINDOW)).toBe("?a=1");
	});
});

describe("previousWindowEnd", () => {
	// Same zone pin as windowDayCount's: a window end worked out in UTC would slip a day for the
	// evening cases, and a runner that ignores TZ fails here instead of passing vacuously.
	let ambientTz: string | undefined;
	beforeEach(() => {
		ambientTz = process.env.TZ;
		process.env.TZ = "America/New_York";
		expect(new Date(2026, 6, 1, 12).getTimezoneOffset()).toBe(240);
	});
	afterEach(() => {
		if (ambientTz === undefined) delete process.env.TZ;
		else process.env.TZ = ambientTz;
	});

	const dayOf = (date: Date) => [
		date.getFullYear(),
		date.getMonth() + 1,
		date.getDate(),
	];

	it("is the day just before a window of that length begins", () => {
		// A 7-day window ending 15 March began on the 9th, so the one before it ends on the 8th.
		expect(dayOf(previousWindowEnd(new Date(2026, 2, 15, 12), 7))).toEqual([
			2026, 3, 8,
		]);
		expect(dayOf(previousWindowEnd(new Date(2026, 2, 15, 12), 30))).toEqual([
			2026, 2, 13,
		]);
	});

	it("reaches across a month and a year", () => {
		// Month to date on 15 March: 15 days, so the previous 15 days end on the last day of February.
		expect(dayOf(previousWindowEnd(new Date(2026, 2, 15, 12), 15))).toEqual([
			2026, 2, 28,
		]);
		expect(dayOf(previousWindowEnd(new Date(2026, 0, 5, 12), 5))).toEqual([
			2025, 12, 31,
		]);
	});

	it("goes by calendar days across a daylight-saving change, whatever the hour", () => {
		// New York springs forward on 8 March 2026: that day is 23 hours long.
		expect(dayOf(previousWindowEnd(new Date(2026, 2, 10, 0, 5), 3))).toEqual([
			2026, 3, 7,
		]);
		expect(dayOf(previousWindowEnd(new Date(2026, 2, 10, 23, 55), 3))).toEqual([
			2026, 3, 7,
		]);
	});
});

// Custom date range (myusage-gow.27). Same zone pin as above: a range read in UTC would slip a
// day for the late-evening "today" cases, and a runner that ignores TZ fails here instead of
// passing vacuously.
describe("custom date ranges", () => {
	let ambientTz: string | undefined;
	beforeEach(() => {
		ambientTz = process.env.TZ;
		process.env.TZ = "America/New_York";
		expect(new Date(2026, 6, 1, 12).getTimezoneOffset()).toBe(240);
	});
	afterEach(() => {
		if (ambientTz === undefined) delete process.env.TZ;
		else process.env.TZ = ambientTz;
	});

	// Built inside each test, after beforeEach has set TZ. 15 March, the evening.
	const today = () => new Date(2026, 2, 15, 22, 30);
	const dayOf = (date: Date) => [
		date.getFullYear(),
		date.getMonth() + 1,
		date.getDate(),
	];

	describe("checkRange", () => {
		it("accepts a range of local calendar days and counts both ends", () => {
			expect(checkRange("2026-03-01", "2026-03-15", today())).toEqual({
				ok: true,
				range: { from: "2026-03-01", to: "2026-03-15" },
				dayCount: 15,
			});
		});

		it("counts a single day, a month boundary and a daylight-saving change by calendar days", () => {
			const count = (from: string, to: string) => {
				const result = checkRange(from, to, today());
				return result.ok ? result.dayCount : result.message;
			};
			expect(count("2026-03-10", "2026-03-10")).toBe(1);
			expect(count("2026-02-27", "2026-03-02")).toBe(4);
			// New York springs forward on 8 March 2026: 23 hours, still one day.
			expect(count("2026-03-07", "2026-03-09")).toBe(3);
		});

		it("accepts a range ending today, however late in the evening it is", () => {
			expect(checkRange("2026-03-15", "2026-03-15", today()).ok).toBe(true);
			expect(
				checkRange("2026-03-15", "2026-03-15", new Date(2026, 2, 15, 23, 59))
					.ok,
			).toBe(true);
		});

		it("allows up to a year, end day included, and no more", () => {
			expect(MAX_RANGE_DAYS).toBe(366);
			// 15 March 2025 through 15 March 2026 is 366 days counting both ends.
			expect(checkRange("2025-03-15", "2026-03-15", today())).toMatchObject({
				ok: true,
				dayCount: 366,
			});
			const tooLong = checkRange("2025-03-14", "2026-03-15", today());
			expect(tooLong.ok).toBe(false);
			expect(tooLong.ok === false && tooLong.message).toMatch(/year/i);
		});

		it("refuses an end before the start, saying so", () => {
			const result = checkRange("2026-03-10", "2026-03-09", today());
			expect(result.ok).toBe(false);
			expect(result.ok === false && result.message).toMatch(/before/i);
		});

		it("refuses an end after today, saying it is in the future", () => {
			const result = checkRange("2026-03-10", "2026-03-16", today());
			expect(result.ok).toBe(false);
			expect(result.ok === false && result.message).toMatch(/future/i);
			// A start in the future is a future end too.
			expect(checkRange("2026-04-01", "2026-04-02", today()).ok).toBe(false);
		});

		it.each([
			["missing", null],
			["undefined", undefined],
			["empty", ""],
			["not a date", "last tuesday"],
			["slashes", "03/01/2026"],
			["unpadded", "2026-3-1"],
			["day that does not exist", "2026-02-30"],
			["month that does not exist", "2026-13-01"],
			["with a time", "2026-03-01T00:00"],
			["with spaces", " 2026-03-01"],
			["trailing text", "2026-03-01x"],
		])("refuses a start that is %s, asking for YYYY-MM-DD", (_name, from) => {
			const result = checkRange(from, "2026-03-10", today());
			expect(result.ok).toBe(false);
			expect(result.ok === false && result.message).toMatch(/start/i);
			expect(result.ok === false && result.message).toMatch(/YYYY-MM-DD/);
		});

		it.each([
			["missing", null],
			["empty", ""],
			["not a date", "tomorrow"],
			["day that does not exist", "2026-04-31"],
		])("refuses an end that is %s, asking for YYYY-MM-DD", (_name, to) => {
			const result = checkRange("2026-03-01", to, today());
			expect(result.ok).toBe(false);
			expect(result.ok === false && result.message).toMatch(/end/i);
			expect(result.ok === false && result.message).toMatch(/YYYY-MM-DD/);
		});

		it("takes 29 February in a leap year and refuses it in any other", () => {
			expect(checkRange("2024-02-29", "2024-03-01", today())).toMatchObject({
				ok: true,
				dayCount: 2,
			});
			expect(checkRange("2026-02-29", "2026-03-01", today()).ok).toBe(false);
		});
	});

	describe("previousRange", () => {
		it("is the range of the same length that ends the day before this one starts", () => {
			expect(previousRange({ from: "2026-03-10", to: "2026-03-15" })).toEqual({
				from: "2026-03-04",
				to: "2026-03-09",
			});
		});

		it("is the day before for a single day", () => {
			expect(previousRange({ from: "2026-03-10", to: "2026-03-10" })).toEqual({
				from: "2026-03-09",
				to: "2026-03-09",
			});
		});

		it("reaches across a month, a year and a leap day", () => {
			expect(previousRange({ from: "2026-03-01", to: "2026-03-05" })).toEqual({
				from: "2026-02-24",
				to: "2026-02-28",
			});
			expect(previousRange({ from: "2026-01-01", to: "2026-01-03" })).toEqual({
				from: "2025-12-29",
				to: "2025-12-31",
			});
			expect(previousRange({ from: "2024-03-01", to: "2024-03-03" })).toEqual({
				from: "2024-02-27",
				to: "2024-02-29",
			});
		});

		it("goes by calendar days across a daylight-saving change", () => {
			expect(previousRange({ from: "2026-03-09", to: "2026-03-10" })).toEqual({
				from: "2026-03-07",
				to: "2026-03-08",
			});
		});
	});

	describe("windowSpan", () => {
		it("is a fixed window's own length, ending now", () => {
			const now = today();
			expect(windowSpan("7d", now)).toEqual({ dayCount: 7, end: now });
			expect(windowSpan("mtd", now)).toEqual({ dayCount: 15, end: now });
		});

		it("is a custom range's days, ending at noon on its last day", () => {
			const span = windowSpan(
				{ from: "2026-03-04", to: "2026-03-10" },
				today(),
			);
			expect(span.dayCount).toBe(7);
			expect(dayOf(span.end)).toEqual([2026, 3, 10]);
			expect(span.end.getHours()).toBe(12);
		});

		it("lets the previous period be the prior range of the same length", () => {
			const range = { from: "2026-03-04", to: "2026-03-10" };
			const { dayCount, end } = windowSpan(range, today());
			// The span the page compares against is the one previousRange names.
			expect(dayOf(previousWindowEnd(end, dayCount))).toEqual([2026, 3, 3]);
			const prior = previousRange(range);
			expect(prior.to).toBe("2026-03-03");
			expect(windowSpan(prior, today()).dayCount).toBe(dayCount);
		});
	});

	describe("selectionFromSearch", () => {
		it("reads a fixed window as it always did", () => {
			expect(selectionFromSearch("?window=7d", today())).toEqual({
				ok: true,
				selection: "7d",
			});
			expect(selectionFromSearch("", today())).toEqual({
				ok: true,
				selection: DEFAULT_WINDOW,
			});
			expect(selectionFromSearch("?window=bogus", today())).toEqual({
				ok: true,
				selection: DEFAULT_WINDOW,
			});
		});

		it("reads a custom range from the window, from and to parameters", () => {
			expect(
				selectionFromSearch(
					"?a=1&window=custom&from=2026-03-01&to=2026-03-10",
					today(),
				),
			).toEqual({
				ok: true,
				selection: { from: "2026-03-01", to: "2026-03-10" },
			});
		});

		it("ignores from and to unless the window is custom", () => {
			expect(
				selectionFromSearch("?from=2026-03-01&to=2026-03-10", today()),
			).toEqual({ ok: true, selection: DEFAULT_WINDOW });
			expect(
				selectionFromSearch("?window=7d&from=junk&to=junk", today()),
			).toEqual({ ok: true, selection: "7d" });
		});

		it("explains a bad range and keeps what was typed, so it can be fixed in place", () => {
			const result = selectionFromSearch(
				"?window=custom&from=2026-03-10&to=2026-03-01",
				today(),
			);
			expect(result).toMatchObject({
				ok: false,
				from: "2026-03-10",
				to: "2026-03-01",
			});
			expect(result.ok === false && result.message).toMatch(/before/i);
		});

		it("explains a custom window with no dates, with empty fields", () => {
			const result = selectionFromSearch("?window=custom", today());
			expect(result).toMatchObject({ ok: false, from: "", to: "" });
			expect(result.ok === false && result.message).toMatch(/YYYY-MM-DD/);
		});
	});

	describe("rangeSearch and windowSearch", () => {
		const params = (search: string) =>
			Object.fromEntries(new URLSearchParams(search));

		it("keeps a range in the query beside the other parameters", () => {
			const range = { from: "2026-03-01", to: "2026-03-10" };
			expect(params(rangeSearch("", range))).toEqual({
				window: "custom",
				from: "2026-03-01",
				to: "2026-03-10",
			});
			expect(params(rangeSearch("?keep=1", range))).toEqual({
				keep: "1",
				window: "custom",
				from: "2026-03-01",
				to: "2026-03-10",
			});
			expect(rangeSearch("", range).startsWith("?")).toBe(true);
		});

		it("replaces an earlier range or window", () => {
			expect(
				params(
					rangeSearch("?window=custom&from=2026-01-01&to=2026-01-02", {
						from: "2026-03-01",
						to: "2026-03-10",
					}),
				),
			).toEqual({ window: "custom", from: "2026-03-01", to: "2026-03-10" });
			expect(
				params(
					rangeSearch("?window=7d", { from: "2026-03-01", to: "2026-03-10" }),
				),
			).toEqual({ window: "custom", from: "2026-03-01", to: "2026-03-10" });
		});

		it("round-trips through selectionFromSearch", () => {
			const range = { from: "2026-03-01", to: "2026-03-10" };
			expect(
				selectionFromSearch(rangeSearch("?keep=1", range), today()),
			).toEqual({ ok: true, selection: range });
		});

		it("choosing a fixed window drops the range from the URL", () => {
			const custom = "?keep=1&window=custom&from=2026-03-01&to=2026-03-10";
			expect(params(windowSearch(custom, "7d"))).toEqual({
				keep: "1",
				window: "7d",
			});
			expect(windowSearch(custom, DEFAULT_WINDOW)).toBe("?keep=1");
			expect(windowSearch("?window=custom&from=a&to=b", DEFAULT_WINDOW)).toBe(
				"",
			);
		});
	});

	describe("selectionLabel", () => {
		it("names a fixed window as before and a custom range by its two days", () => {
			expect(selectionLabel("7d")).toBe("Last 7 days");
			expect(selectionLabel("mtd")).toBe("Month to date");
			expect(selectionLabel({ from: "2026-03-01", to: "2026-03-10" })).toBe(
				"2026-03-01 to 2026-03-10",
			);
		});
	});
});
