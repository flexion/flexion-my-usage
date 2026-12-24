import { describe, expect, it } from "vitest";
import { DAYS_PER_MONTH, formatMultiple, planValue } from "./planValue";

describe("planValue", () => {
	it("a month is 30 days, the length of the default window", () => {
		expect(DAYS_PER_MONTH).toBe(30);
	});

	it("a full 30-day window is the whole monthly price", () => {
		expect(planValue(84, 20, 30)).toEqual({ proratedPrice: 20, multiple: 4.2 });
	});

	it("a shorter window pays a proportional share of the month", () => {
		expect(planValue(14, 30, 7)).toEqual({ proratedPrice: 7, multiple: 2 });
	});

	it("a longer window pays more than one month", () => {
		expect(planValue(120, 20, 90)).toEqual({
			proratedPrice: 60,
			multiple: 2,
		});
	});

	it("a window that cost nothing is worth 0x the plan, not a missing tile", () => {
		expect(planValue(0, 20, 30)).toEqual({ proratedPrice: 20, multiple: 0 });
	});

	it("usage under the prorated price is a multiple below 1", () => {
		expect(planValue(5, 20, 30)?.multiple).toBe(0.25);
	});

	it("no price entered means no value to show", () => {
		expect(planValue(84, null, 30)).toBeNull();
	});

	it("a price of zero or less is no price", () => {
		expect(planValue(84, 0, 30)).toBeNull();
		expect(planValue(84, -20, 30)).toBeNull();
	});

	it("a window of no days has no prorated price to divide by", () => {
		expect(planValue(84, 20, 0)).toBeNull();
	});
});

describe("formatMultiple", () => {
	it.each([
		[4.2, "4.2x"],
		[4.24, "4.2x"],
		[4.26, "4.3x"],
		[0, "0.0x"],
		[0.25, "0.3x"],
		[12, "12.0x"],
	])("%s -> %s", (multiple, expected) => {
		expect(formatMultiple(multiple)).toBe(expected);
	});
});
