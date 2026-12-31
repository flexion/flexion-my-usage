import { afterEach, beforeEach, describe, expect, it } from "vitest";
import {
	checkRange,
	comparesToSameTime,
	DEFAULT_WINDOW,
	parseWindow,
	pickerLimits,
	previousPeriodStop,
	previousWindowEnd,
	rangeSearch,
	selectionFromSearch,
	selectionLabel,
	type UsageWindow,
	WINDOW_IDS,
	windowDayCount,
	windowDays,
	windowSearch,
	windowSpan,
} from "./usage-window.js";

describe("parseWindow", () => {
	it.each([
		["today", "today"],
		["7d", "7d"],
		["30d", "30d"],
		["90d", "90d"],
		["mtd", "mtd"],
		["last-month", "last-month"],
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

	it("today is one day whatever the date or the hour", () => {
		expect(windowDayCount("today", midMonth())).toBe(1);
		expect(windowDayCount("today", new Date(2026, 2, 1, 0, 5))).toBe(1);
		expect(windowDayCount("today", new Date(2026, 0, 31, 23, 55))).toBe(1);
		expect(windowDayCount("today", new Date(2026, 11, 31, 12))).toBe(1);
	});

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

	it("last month counts every day of the previous calendar month, whatever day it is now", () => {
		// 31 March: stepping the month back with setMonth would land in March again.
		expect(windowDayCount("last-month", new Date(2026, 2, 31, 12))).toBe(28);
		expect(windowDayCount("last-month", new Date(2028, 2, 31, 12))).toBe(29);
		expect(windowDayCount("last-month", new Date(2027, 0, 15, 12))).toBe(31);
		expect(windowDayCount("last-month", new Date(2026, 4, 1, 0, 5))).toBe(30);
		// 23:55 on 31 March in New York is already 1 April in UTC.
		expect(windowDayCount("last-month", new Date(2026, 2, 31, 23, 55))).toBe(
			28,
		);
	});
});

describe("selectionFromSearch: the fixed windows", () => {
	const read = (search: string) =>
		selectionFromSearch(search, new Date(2026, 2, 15, 12));
	const chose = (selection: UsageWindow) => ({ ok: true, selection });

	it("reads the window query parameter, ignoring the rest", () => {
		expect(read("?window=today")).toEqual(chose("today"));
		expect(read("?window=7d")).toEqual(chose("7d"));
		expect(read("?a=1&window=mtd&b=2")).toEqual(chose("mtd"));
		expect(read("?window=last-month")).toEqual(chose("last-month"));
	});

	it("falls back to the default when it is missing or invalid", () => {
		expect(read("?other=7d")).toEqual(chose(DEFAULT_WINDOW));
		expect(read("?window=")).toEqual(chose(DEFAULT_WINDOW));
	});

	it("takes the first of a repeated parameter, falling back if that one is invalid", () => {
		expect(read("?window=7d&window=90d")).toEqual(chose("7d"));
		expect(read("?window=bogus&window=7d")).toEqual(chose(DEFAULT_WINDOW));
	});
});

describe("windowSearch", () => {
	it("round-trips Today through the address", () => {
		const search = windowSearch("?a=1", "today");
		expect(search).toBe("?a=1&window=today");
		expect(selectionFromSearch(search, new Date(2026, 2, 15, 12))).toEqual({
			ok: true,
			selection: "today",
		});
	});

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

	it("for the one day of Today, is yesterday: across a month end, a year end and a daylight-saving change", () => {
		const dayBefore = (now: Date) =>
			dayOf(previousWindowEnd(now, windowDayCount("today", now)));
		expect(dayBefore(new Date(2026, 2, 15, 12))).toEqual([2026, 3, 14]);
		expect(dayBefore(new Date(2026, 2, 1, 0, 5))).toEqual([2026, 2, 28]);
		expect(dayBefore(new Date(2026, 0, 1, 23, 55))).toEqual([2025, 12, 31]);
		// New York springs forward on 8 March 2026 (a 23-hour day) and falls back on 1 November
		// (a 25-hour one): yesterday is still the day before, early or late.
		expect(dayBefore(new Date(2026, 2, 9, 0, 5))).toEqual([2026, 3, 8]);
		expect(dayBefore(new Date(2026, 2, 8, 23, 55))).toEqual([2026, 3, 7]);
		expect(dayBefore(new Date(2026, 10, 2, 0, 5))).toEqual([2026, 11, 1]);
		expect(dayBefore(new Date(2026, 10, 1, 23, 55))).toEqual([2026, 10, 31]);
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

	describe("windowSpan", () => {
		it("is a fixed window's own length, ending now", () => {
			const now = today();
			expect(windowSpan("7d", now)).toEqual({ dayCount: 7, end: now });
			expect(windowSpan("mtd", now)).toEqual({ dayCount: 15, end: now });
		});

		it.each([
			["2026-03-31", [2026, 2, 28], 28],
			["2028-03-31", [2028, 2, 29], 29],
			["2027-01-15", [2026, 12, 31], 31],
			["2026-03-01", [2026, 2, 28], 28],
			["2026-04-15", [2026, 3, 31], 31],
		])(
			"is the previous calendar month from %s, ending at noon on its last day",
			(today, last, dayCount) => {
				const [y, m, d] = today.split("-").map(Number) as [
					number,
					number,
					number,
				];
				const span = windowSpan("last-month", new Date(y, m - 1, d, 20));
				expect(span.dayCount).toBe(dayCount);
				expect(dayOf(span.end)).toEqual(last);
				expect(span.end.getHours()).toBe(12);
			},
		);

		it("is a custom range's days, ending on its last day", () => {
			const span = windowSpan(
				{ from: "2026-03-04", to: "2026-03-10" },
				today(),
			);
			expect(span.dayCount).toBe(7);
			expect(dayOf(span.end)).toEqual([2026, 3, 10]);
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
			expect(selectionLabel("today")).toBe("Today");
			expect(selectionLabel("7d")).toBe("Last 7 days");
			expect(selectionLabel("mtd")).toBe("Month to date");
			expect(selectionLabel({ from: "2026-03-01", to: "2026-03-10" })).toBe(
				"2026-03-01 to 2026-03-10",
			);
		});
	});
});

// A zone far ahead of UTC (Kiritimati, UTC+14, no daylight saving): local and UTC days disagree for
// most of the day, so a range worked out in UTC fails here and passes in New York.
describe("custom date ranges in a zone ahead of UTC", () => {
	let ambientTz: string | undefined;
	beforeEach(() => {
		ambientTz = process.env.TZ;
		process.env.TZ = "Pacific/Kiritimati";
		expect(new Date(2026, 6, 1, 12).getTimezoneOffset()).toBe(-840);
	});
	afterEach(() => {
		if (ambientTz === undefined) delete process.env.TZ;
		else process.env.TZ = ambientTz;
	});

	it("takes today as the local day: early on the 15th there, it is still the 14th in UTC", () => {
		const earlyOnThe15th = new Date(2026, 2, 15, 1);
		expect(earlyOnThe15th.toISOString().slice(0, 10)).toBe("2026-03-14");
		expect(checkRange("2026-03-15", "2026-03-15", earlyOnThe15th).ok).toBe(
			true,
		);
		expect(checkRange("2026-03-15", "2026-03-16", earlyOnThe15th).ok).toBe(
			false,
		);
	});

	it("ends a custom range at noon on its last local day", () => {
		const { dayCount, end } = windowSpan(
			{ from: "2026-03-04", to: "2026-03-10" },
			new Date(2026, 2, 15, 1),
		);
		expect(dayCount).toBe(7);
		expect([end.getFullYear(), end.getMonth() + 1, end.getDate()]).toEqual([
			2026, 3, 10,
		]);
		// Noon there is the evening before in UTC: the local day is the one that counts.
		expect(end.toISOString()).toBe("2026-03-09T22:00:00.000Z");
	});
});

// myusage-gow.83: Today is part of a day, so what it is compared with is part of yesterday.
describe("previousPeriodStop", () => {
	// Zone pinned to one with daylight saving: a stop worked out by subtracting 24 hours lands an
	// hour off on the days around a change, and a runner that ignores TZ fails here, not vacuously.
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

	const fields = (date: Date | undefined) =>
		date && [
			date.getFullYear(),
			date.getMonth() + 1,
			date.getDate(),
			date.getHours(),
			date.getMinutes(),
			date.getSeconds(),
			date.getMilliseconds(),
		];

	it("for Today is the same local clock time on the day before, to the millisecond", () => {
		expect(
			fields(previousPeriodStop("today", new Date(2026, 2, 4, 9, 0))),
		).toEqual([2026, 3, 3, 9, 0, 0, 0]);
		expect(
			fields(
				previousPeriodStop("today", new Date(2026, 2, 4, 21, 41, 27, 250)),
			),
		).toEqual([2026, 3, 3, 21, 41, 27, 250]);
	});

	it("reaches across a month end and a year end", () => {
		expect(
			fields(previousPeriodStop("today", new Date(2026, 2, 1, 0, 5))),
		).toEqual([2026, 2, 28, 0, 5, 0, 0]);
		expect(
			fields(previousPeriodStop("today", new Date(2026, 0, 1, 23, 55))),
		).toEqual([2025, 12, 31, 23, 55, 0, 0]);
	});

	it("keeps the local clock time on the day after a clock change (23 and 25 hours long) and on the change day itself", () => {
		// Spring forward, 8 March 2026: now is the 9th and the stop is 09:00 on the 8th (EDT).
		const spring = previousPeriodStop("today", new Date(2026, 2, 9, 9, 0));
		expect(fields(spring)).toEqual([2026, 3, 8, 9, 0, 0, 0]);
		expect(spring?.toISOString()).toBe("2026-03-08T13:00:00.000Z");
		// On the change day itself, a day later than the 7th: 24 hours back would read 08:00.
		const onSpring = previousPeriodStop("today", new Date(2026, 2, 8, 9, 0));
		expect(fields(onSpring)).toEqual([2026, 3, 7, 9, 0, 0, 0]);
		// Fall back, 1 November 2026: the day after, and the change day itself.
		const fall = previousPeriodStop("today", new Date(2026, 10, 2, 9, 0));
		expect(fields(fall)).toEqual([2026, 11, 1, 9, 0, 0, 0]);
		expect(fall?.toISOString()).toBe("2026-11-01T14:00:00.000Z");
		const onFall = previousPeriodStop("today", new Date(2026, 10, 1, 9, 0));
		expect(fields(onFall)).toEqual([2026, 10, 31, 9, 0, 0, 0]);
		expect(onFall?.toISOString()).toBe("2026-10-31T13:00:00.000Z");
	});

	it("when the same clock time does not exist or happens twice yesterday, takes what JavaScript's local-time rules give", () => {
		// The chosen behavior, pinned so a change is deliberate: the stop is built from local calendar
		// fields, so a time that falls in a skipped hour resolves forward, and a repeated hour
		// resolves to its first occurrence.
		// Now 02:30 on 9 March: 02:30 on the 8th was skipped (02:00 became 03:00), so the stop is
		// 03:30 EDT, the hour after it.
		const skipped = previousPeriodStop("today", new Date(2026, 2, 9, 2, 30));
		expect(fields(skipped)).toEqual([2026, 3, 8, 3, 30, 0, 0]);
		expect(skipped?.toISOString()).toBe("2026-03-08T07:30:00.000Z");
		// Now 01:30 EST on 2 November: 01:30 on 1 November happened twice, and the stop is the
		// first of them, EDT.
		const repeated = previousPeriodStop(
			"today",
			new Date("2026-11-02T06:30:00.000Z"),
		);
		expect(fields(repeated)).toEqual([2026, 11, 1, 1, 30, 0, 0]);
		expect(repeated?.toISOString()).toBe("2026-11-01T05:30:00.000Z");
	});

	it("is nothing for every other window, so the whole previous period counts", () => {
		const now = new Date(2026, 2, 4, 9, 0);
		for (const window of WINDOW_IDS.filter((id) => id !== "today")) {
			expect(previousPeriodStop(window, now), window).toBeUndefined();
		}
	});

	it("is nothing for a custom range, a range of one day included", () => {
		const now = new Date(2026, 2, 4, 9, 0);
		expect(
			previousPeriodStop({ from: "2026-03-04", to: "2026-03-04" }, now),
		).toBeUndefined();
		expect(
			previousPeriodStop({ from: "2026-02-20", to: "2026-03-04" }, now),
		).toBeUndefined();
	});
});

describe("comparesToSameTime", () => {
	it("is true for Today alone", () => {
		expect(comparesToSameTime("today")).toBe(true);
		for (const window of WINDOW_IDS.filter((id) => id !== "today")) {
			expect(comparesToSameTime(window), window).toBe(false);
		}
		expect(comparesToSameTime({ from: "2026-03-04", to: "2026-03-04" })).toBe(
			false,
		);
	});
});

// myusage-gow.86: Custom opens on the days of the window in view, and its pickers stop at today.
describe("windowDays", () => {
	it.each<[UsageWindow, Date, string, string]>([
		["7d", new Date(2026, 2, 14, 13), "2026-03-08", "2026-03-14"],
		["30d", new Date(2026, 2, 14, 13), "2026-02-13", "2026-03-14"],
		["90d", new Date(2026, 2, 14, 13), "2025-12-15", "2026-03-14"],
		["mtd", new Date(2026, 2, 14, 13), "2026-03-01", "2026-03-14"],
		["mtd", new Date(2026, 2, 1, 0, 5), "2026-03-01", "2026-03-01"],
		["today", new Date(2026, 2, 14, 13), "2026-03-14", "2026-03-14"],
		["last-month", new Date(2026, 2, 14, 13), "2026-02-01", "2026-02-28"],
		["last-month", new Date(2026, 0, 5, 9), "2025-12-01", "2025-12-31"],
		["last-month", new Date(2024, 2, 31, 9), "2024-02-01", "2024-02-29"],
	])("%s on %s covers %s to %s", (window, now, from, to) => {
		expect(windowDays(window, now)).toEqual({ from, to });
	});

	it("counts the same number of days as windowDayCount, whatever the window", () => {
		const now = new Date(2026, 2, 14, 13);
		for (const id of WINDOW_IDS) {
			const { from, to } = windowDays(id, now);
			const checked = checkRange(from, to, new Date(2026, 3, 20));
			expect(checked.ok && checked.dayCount).toBe(windowDayCount(id, now));
		}
	});
});

describe("pickerLimits", () => {
	const now = new Date(2026, 2, 14, 13);

	it("stops both pickers at today's local day", () => {
		expect(pickerLimits("2026-03-01", now).max).toBe("2026-03-14");
		expect(pickerLimits("", now).max).toBe("2026-03-14");
	});

	it("keeps the end from before a start that is a real day", () => {
		expect(pickerLimits("2026-03-01", now).endMin).toBe("2026-03-01");
	});

	it.each([["", "empty"], ["2026-02-30", "not a real day"], ["soon", "text"]])(
		"puts no lower limit on the end when the start is %j (%s)",
		(from) => {
			expect(pickerLimits(from, now).endMin).toBeUndefined();
		},
	);
});

describe("pickerLimits in a zone behind UTC", () => {
	let ambientTz: string | undefined;
	beforeEach(() => {
		ambientTz = process.env.TZ;
		process.env.TZ = "Pacific/Pago_Pago";
		expect(new Date(2026, 6, 1, 12).getTimezoneOffset()).toBe(660);
	});
	afterEach(() => {
		if (ambientTz === undefined) delete process.env.TZ;
		else process.env.TZ = ambientTz;
	});

	it("takes today as the local day: at 23:30 on the 14th there it is already the 15th in UTC", () => {
		const lateOnThe14th = new Date(2026, 2, 14, 23, 30);
		expect(lateOnThe14th.toISOString().slice(0, 10)).toBe("2026-03-15");
		expect(pickerLimits("", lateOnThe14th).max).toBe("2026-03-14");
		expect(windowDays("today", lateOnThe14th)).toEqual({
			from: "2026-03-14",
			to: "2026-03-14",
		});
	});
});
