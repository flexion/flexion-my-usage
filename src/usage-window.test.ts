import { describe, expect, it } from "vitest";
import {
	DEFAULT_WINDOW,
	parseWindow,
	WINDOW_OPTIONS,
	windowDayCount,
	windowFromSearch,
	windowLabel,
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

	it("the default is the long-standing 30-day rolling window", () => {
		expect(DEFAULT_WINDOW).toBe("30d");
	});
});

describe("windowDayCount", () => {
	const midMonth = new Date(2026, 2, 15, 12);

	it("rolling windows are their own length, whatever the date", () => {
		expect(windowDayCount("7d", midMonth)).toBe(7);
		expect(windowDayCount("30d", midMonth)).toBe(30);
		expect(windowDayCount("90d", midMonth)).toBe(90);
	});

	it("month to date counts the local calendar days from the 1st through today", () => {
		expect(windowDayCount("mtd", midMonth)).toBe(15);
		expect(windowDayCount("mtd", new Date(2026, 2, 1, 0, 5))).toBe(1);
		expect(windowDayCount("mtd", new Date(2026, 0, 31, 23, 55))).toBe(31);
	});
});

describe("windowLabel", () => {
	it("names a rolling window by its length and month to date as itself", () => {
		expect(windowLabel("7d")).toBe("Last 7 days");
		expect(windowLabel("30d")).toBe("Last 30 days");
		expect(windowLabel("90d")).toBe("Last 90 days");
		expect(windowLabel("mtd")).toBe("Month to date");
	});
});

describe("WINDOW_OPTIONS", () => {
	it("offers 7, 30 and 90 days and month to date, in that order", () => {
		expect(WINDOW_OPTIONS).toEqual([
			{ value: "7d", label: "7 days" },
			{ value: "30d", label: "30 days" },
			{ value: "90d", label: "90 days" },
			{ value: "mtd", label: "Month to date" },
		]);
	});
});

describe("windowFromSearch", () => {
	it("reads the window query parameter, ignoring the rest", () => {
		expect(windowFromSearch("?window=7d")).toBe("7d");
		expect(windowFromSearch("?a=1&window=mtd&b=2")).toBe("mtd");
	});

	it("falls back to the default when it is missing, repeated badly or invalid", () => {
		expect(windowFromSearch("")).toBe(DEFAULT_WINDOW);
		expect(windowFromSearch("?other=7d")).toBe(DEFAULT_WINDOW);
		expect(windowFromSearch("?window=bogus")).toBe(DEFAULT_WINDOW);
		expect(windowFromSearch("?window=")).toBe(DEFAULT_WINDOW);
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
