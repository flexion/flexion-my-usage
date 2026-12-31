import { describe, expect, it } from "vitest";
import {
	describeTrend,
	NOISE_FLOOR_PCT,
	percentChange,
	previousLabel,
	trendOf,
	versusPhrase,
} from "./trend";

describe("percentChange", () => {
	it("is the change relative to the previous value, as a percentage", () => {
		expect(percentChange(150, 100)).toBe(50);
		expect(percentChange(75, 100)).toBe(-25);
		expect(percentChange(100, 100)).toBe(0);
	});

	it("has no answer when the previous period had nothing to compare to", () => {
		expect(percentChange(5, 0)).toBeNull();
		expect(percentChange(0, 0)).toBeNull();
	});
});

describe("trendOf", () => {
	it("calls a rise past the noise floor up, and a fall down", () => {
		expect(trendOf(120, 100)).toMatchObject({ direction: "up", percent: 20 });
		expect(trendOf(80, 100)).toMatchObject({ direction: "down", percent: -20 });
	});

	it("calls a change inside the noise floor flat, but still reports it", () => {
		expect(trendOf(102, 100)).toEqual({
			direction: "flat",
			percent: 2,
			tone: "neutral",
		});
		expect(trendOf(98, 100)).toMatchObject({ direction: "flat", percent: -2 });
		expect(trendOf(100, 100)).toMatchObject({ direction: "flat", percent: 0 });
	});

	it("treats a change of exactly the noise floor as a real one", () => {
		expect(NOISE_FLOOR_PCT).toBe(5);
		expect(trendOf(105, 100).direction).toBe("up");
		expect(trendOf(95, 100).direction).toBe("down");
		expect(trendOf(104.9, 100).direction).toBe("flat");
	});

	it("calls usage from a previous period of zero new, with no percentage", () => {
		expect(trendOf(3, 0)).toEqual({
			direction: "new",
			percent: null,
			tone: "neutral",
		});
	});

	it("has nothing to say when both periods are empty", () => {
		expect(trendOf(0, 0)).toEqual({
			direction: "none",
			percent: null,
			tone: "neutral",
		});
	});

	it("calls usage that stopped down, 100% off", () => {
		expect(trendOf(0, 40)).toMatchObject({ direction: "down", percent: -100 });
	});

	it("reads a swing smaller than minDelta as flat however large it is in percent", () => {
		// $0.004 against nothing is a jump from zero, but not one worth a badge.
		expect(trendOf(0.004, 0, { minDelta: 0.01 })).toMatchObject({
			direction: "flat",
			percent: null,
		});
		expect(trendOf(0.006, 0.002, { minDelta: 0.01 })).toMatchObject({
			direction: "flat",
			percent: 200,
		});
		// At or past minDelta the usual rules apply again.
		expect(trendOf(0.02, 0.01, { minDelta: 0.01 }).direction).toBe("up");
	});

	describe("when a rise is the thing to notice", () => {
		const opts = { risingIsBad: true };

		it("marks a rise and new usage as an alert, and a fall as good", () => {
			expect(trendOf(150, 100, opts).tone).toBe("alert");
			expect(trendOf(5, 0, opts).tone).toBe("alert");
			expect(trendOf(50, 100, opts).tone).toBe("good");
		});

		it("leaves flat and empty periods neutral", () => {
			expect(trendOf(101, 100, opts).tone).toBe("neutral");
			expect(trendOf(0, 0, opts).tone).toBe("neutral");
		});
	});

	it("keeps every direction neutral unless a rise is said to be bad", () => {
		expect(trendOf(150, 100).tone).toBe("neutral");
		expect(trendOf(50, 100).tone).toBe("neutral");
		expect(trendOf(5, 0).tone).toBe("neutral");
	});
});

describe("describeTrend", () => {
	it("writes a rise with an up arrow and a fall with a down arrow", () => {
		expect(describeTrend(trendOf(150, 100))).toEqual({
			text: "▲ 50%",
			words: "up 50%",
		});
		expect(describeTrend(trendOf(75, 100))).toEqual({
			text: "▼ 25%",
			words: "down 25%",
		});
	});

	it("keeps a decimal under 10% and rounds above it", () => {
		expect(describeTrend(trendOf(112.34, 100))?.text).toBe("▲ 12%");
		expect(describeTrend(trendOf(107.3, 100))?.text).toBe("▲ 7.3%");
	});

	it("prints 10% the same way either side of the decimal rule", () => {
		expect(describeTrend(trendOf(110, 100))?.text).toBe("▲ 10%");
		// 9.96% rounds to 10, so it reads "10%", not "10.0%".
		expect(describeTrend(trendOf(109.96, 100))?.text).toBe("▲ 10%");
		expect(describeTrend(trendOf(109.9, 100))?.text).toBe("▲ 9.9%");
	});

	it("caps a very large rise instead of printing digits nobody reads", () => {
		expect(describeTrend(trendOf(1_000_000, 1))?.text).toBe("▲ 999%+");
		// 999% is still a figure; past it, only the cap.
		expect(describeTrend(trendOf(1099, 100))?.text).toBe("▲ 999%");
		expect(describeTrend(trendOf(1100, 100))?.text).toBe("▲ 999%+");
	});

	it("writes flat, new and empty periods in words", () => {
		expect(describeTrend(trendOf(101, 100))).toEqual({
			text: "● flat",
			words: "flat",
		});
		expect(describeTrend(trendOf(3, 0))).toEqual({
			text: "● new",
			words: "new, nothing before",
		});
		expect(describeTrend(trendOf(0, 0))).toBeNull();
	});
});

describe("previousLabel", () => {
	it("names the previous period by its length in days", () => {
		expect(previousLabel(30)).toBe("previous 30 days");
		expect(previousLabel(7)).toBe("previous 7 days");
		expect(previousLabel(1)).toBe("previous day");
	});

	it("for Today says yesterday by the same time, whatever the day count", () => {
		expect(previousLabel(1, true)).toBe("yesterday by the same time");
		expect(previousLabel(7, true)).toBe("yesterday by the same time");
	});

	it("is the present text when it is not told Today", () => {
		expect(previousLabel(30, false)).toBe("previous 30 days");
		expect(previousLabel(1, false)).toBe("previous day");
	});
});

describe("versusPhrase", () => {
	it("puts the article before a period named by its length", () => {
		expect(versusPhrase("previous 30 days")).toBe(
			"versus the previous 30 days",
		);
		expect(versusPhrase("previous day")).toBe("versus the previous day");
	});

	it("reads yesterday by the same time without an article", () => {
		expect(versusPhrase("yesterday by the same time")).toBe(
			"versus yesterday by the same time",
		);
	});
});
