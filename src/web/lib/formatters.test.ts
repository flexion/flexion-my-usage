import { describe, expect, it } from "vitest";
import {
	formatCurrency,
	formatDuration,
	formatInt,
	formatPercent,
	formatRate,
	formatTokens,
} from "./formatters";

describe("formatCurrency", () => {
	it.each([
		[0, "$0.00"],
		[Number.NaN, "$0.00"],
		[12.345, "$12.35"],
		[0.01, "$0.01"],
		[0.0045, "$0.0045"],
		[-0.0045, "$-0.0045"],
		[-3.5, "$-3.50"],
		[999.99, "$999.99"],
		[1000, "$1,000.00"],
		[12345.678, "$12,345.68"],
		[123456.78, "$123,456.78"],
		[1234567.5, "$1,234,567.50"],
		[1_000_000_000, "$1,000,000,000.00"],
		[-1234.5, "$-1,234.50"],
		[-1000, "$-1,000.00"],
		[-123456.78, "$-123,456.78"],
	])("%s -> %s", (n, expected) => {
		expect(formatCurrency(n)).toBe(expected);
	});

	it("would fail if faked: rounding that carries into a new group is grouped after the carry, not before", () => {
		// Grouping the number first and rounding after prints "$1000.00" here.
		expect(formatCurrency(999.999)).toBe("$1,000.00");
		expect(formatCurrency(-999.999)).toBe("$-1,000.00");
		// Grouping only one comma fails here.
		expect(formatCurrency(1234567.5)).toBe("$1,234,567.50");
	});

	it("leaves amounts under a cent at four places, with no separator to add", () => {
		expect(formatCurrency(0.0045)).toBe("$0.0045");
		expect(formatCurrency(0.0099)).toBe("$0.0099");
		expect(formatCurrency(-0.0045)).toBe("$-0.0045");
	});
});

describe("formatRate", () => {
	it.each([
		[0, "$0.00"],
		[3, "$3.00"],
		[0.3, "$0.30"],
		[3.75, "$3.75"],
		[25, "$25.00"],
		[0.075, "$0.075"],
		[0.01875, "$0.01875"],
		[0.0000001, "$0.0000001"],
		[1_000_000, "$1000000.00"],
		[12345.678, "$12345.678"],
	])("%s is %s: at least cents, and every place the price has", (n, text) => {
		expect(formatRate(n)).toBe(text);
	});
});

describe("formatTokens", () => {
	it.each([
		[0, "0"],
		[Number.NaN, "0"],
		[999.4, "999"],
		[1_000, "1.0k"],
		[42_049, "42.0k"],
		[1_200_000, "1.20M"],
		[7_060_000_000, "7.06B"],
		[-2_500, "-2.5k"],
	])("%s -> %s", (n, expected) => {
		expect(formatTokens(n)).toBe(expected);
	});
});

describe("formatInt", () => {
	it.each([
		[0, "0"],
		[Number.NaN, "0"],
		[1_234_567, "1,234,567"],
	])("%s -> %s", (n, expected) => {
		expect(formatInt(n)).toBe(expected);
	});
});

describe("formatPercent", () => {
	it.each([
		[0, "0.0%"],
		[0.6, "60.0%"],
		[0.12345, "12.3%"],
		[1, "100.0%"],
	])("%s -> %s", (ratio, expected) => {
		expect(formatPercent(ratio)).toBe(expected);
	});

	it("is a dash for a ratio that couldn't be measured", () => {
		expect(formatPercent(null)).toBe("-");
	});
});

describe("formatDuration", () => {
	it.each([
		[1, "1 ms"],
		// Positive, but under half a millisecond: still a measurement, never "0 ms".
		[0.4, "1 ms"],
		[850, "850 ms"],
		[849.6, "850 ms"],
		[1_000, "1.0 s"],
		[2_500, "2.5 s"],
		[12_340, "12.3 s"],
		[59_000, "59.0 s"],
		[60_000, "1 min 0 s"],
		[90_000, "1 min 30 s"],
		[125_400, "2 min 5 s"],
		// The edges of each unit: the last value that stays in it, and the first that leaves.
		[999.4, "999 ms"],
		[999.5, "1.0 s"],
		[59_949, "59.9 s"],
		[59_950, "1 min 0 s"],
		// Rounding that crosses a unit boundary carries into the larger unit.
		[999.6, "1.0 s"],
		[59_960, "1 min 0 s"],
		[119_600, "2 min 0 s"],
	])("%d ms reads as %s", (ms, expected) => {
		expect(formatDuration(ms)).toBe(expected);
	});

	it("reads a figure that is not a duration as not reported, like formatPercent(null)", () => {
		expect(formatDuration(Number.NaN)).toBe("-");
		expect(formatDuration(0)).toBe("-");
		expect(formatDuration(-5)).toBe("-");
		expect(formatDuration(Number.POSITIVE_INFINITY)).toBe("-");
	});
});
