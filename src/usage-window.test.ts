import { afterEach, beforeEach, describe, expect, it } from "vitest";
import {
	DEFAULT_WINDOW,
	parseWindow,
	windowDayCount,
	windowFromSearch,
	windowSearch,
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
