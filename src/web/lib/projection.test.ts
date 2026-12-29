import { describe, expect, it } from "vitest";
import { monthProjection } from "./projection";
import { evenCosts, monthDays } from "./projection.fixtures.js";

describe("monthProjection: month to date", () => {
	it("projects 18 days of a 31-day month: cost so far / days elapsed x days in the month", () => {
		// July 2026: 31 days. Seventeen days at $20 and one at $72.10 make $412.10 so far.
		// 412.10 / 18 x 31 = 709.7278 (to four places).
		const costs = [...evenCosts(17, 20), 72.1];
		const projection = monthProjection("mtd", monthDays(2026, 7, costs));
		expect(projection?.elapsedDays).toBe(18);
		expect(projection?.daysInMonth).toBe(31);
		expect(projection?.daysLeft).toBe(13);
		expect(projection?.costSoFar).toBeCloseTo(412.1, 6);
		expect(projection?.projected).toBeCloseTo(709.7278, 4);
	});

	it("counts every day since the 1st as elapsed, a quiet one with no cost included", () => {
		// September 2026, 30 days: $10 + $0 + $0 + $20 = $30 over 4 days. 30 / 4 x 30 = 225.
		const projection = monthProjection(
			"mtd",
			monthDays(2026, 9, [10, 0, 0, 20]),
		);
		expect(projection?.elapsedDays).toBe(4);
		expect(projection?.projected).toBeCloseTo(225, 6);
	});

	it("counts the quiet days before the first cost as elapsed too", () => {
		// September, 30 days: $0 + $0 + $10 + $20 = $30 over 4 days. 30 / 4 x 30 = 225.
		const projection = monthProjection(
			"mtd",
			monthDays(2026, 9, [0, 0, 10, 20]),
		);
		expect(projection?.elapsedDays).toBe(4);
		expect(projection?.daysLeft).toBe(26);
		expect(projection?.costSoFar).toBe(30);
		expect(projection?.projected).toBe(225);
	});

	// Ten days at $10 are $100 so far; 100 / 10 x the days in the month.
	it.each([
		["February in a leap year", 2028, 29, 19, 290],
		["February in a common year", 2026, 28, 18, 280],
		["February in a century year that is not a leap year", 2100, 28, 18, 280],
		["February in a century year that is a leap year", 2000, 29, 19, 290],
	])(
		"uses the right length for %s",
		(_name, year, daysInMonth, daysLeft, projected) => {
			const projection = monthProjection(
				"mtd",
				monthDays(year, 2, evenCosts(10, 10)),
			);
			expect(projection?.daysInMonth).toBe(daysInMonth);
			expect(projection?.daysLeft).toBe(daysLeft);
			expect(projection?.projected).toBeCloseTo(projected, 6);
		},
	);

	it("projects the 1st as one day's cost for every day of the month", () => {
		// September, 30 days: $5 x 30 = $150.
		const projection = monthProjection("mtd", monthDays(2026, 9, [5]));
		expect(projection?.elapsedDays).toBe(1);
		expect(projection?.daysInMonth).toBe(30);
		expect(projection?.daysLeft).toBe(29);
		expect(projection?.costSoFar).toBe(5);
		expect(projection?.projected).toBe(150);
	});

	// Every day but the last costs $3, the last $7.50: (length - 1) x 3 + 7.50 is the total.
	it.each([
		["a 31-day month", 2026, 12, 31, 97.5], // 30 x 3 + 7.5
		["a 30-day month", 2026, 9, 30, 94.5], // 29 x 3 + 7.5
		["February in a leap year", 2028, 2, 29, 91.5], // 28 x 3 + 7.5
		["February in a common year", 2026, 2, 28, 88.5], // 27 x 3 + 7.5
	])(
		"on the last day of %s the projection is the cost so far, with 0 days left",
		(_name, year, month, length, total) => {
			const costs = [...evenCosts(length - 1, 3), 7.5];
			const projection = monthProjection("mtd", monthDays(year, month, costs));
			expect(projection?.elapsedDays).toBe(length);
			expect(projection?.daysInMonth).toBe(length);
			expect(projection?.daysLeft).toBe(0);
			expect(projection?.costSoFar).toBeCloseTo(total, 6);
			expect(projection?.projected).toBe(projection?.costSoFar);
		},
	);

	it("is exactly the cost so far on the last day even when the cost per day is not a round figure", () => {
		// 31 days summing to $62.625: 62.625 / 31 x 31 is 62.62499999999999, a cent off on screen.
		const costs = [...evenCosts(30, 2), 2.625];
		const projection = monthProjection("mtd", monthDays(2026, 12, costs));
		expect(projection?.costSoFar).toBe(62.625);
		expect(projection?.projected).toBe(62.625);
	});

	it("gives different projections for the same cost so far on different days of the month", () => {
		// $60 by the 10th and $60 by the 20th of September (30 days):
		// 60 / 10 x 30 = 180 against 60 / 20 x 30 = 90.
		const early = monthProjection("mtd", monthDays(2026, 9, evenCosts(10, 6)));
		const late = monthProjection("mtd", monthDays(2026, 9, evenCosts(20, 3)));
		expect(early?.costSoFar).toBeCloseTo(60, 6);
		expect(late?.costSoFar).toBeCloseTo(60, 6);
		expect(early?.projected).toBeCloseTo(180, 6);
		expect(late?.projected).toBeCloseTo(90, 6);
	});

	it("gives nothing while the month has no cost, however many days have passed", () => {
		expect(
			monthProjection("mtd", monthDays(2026, 9, evenCosts(12, 0))),
		).toBeNull();
	});
});

describe("monthProjection: every other window", () => {
	const days = monthDays(2026, 9, evenCosts(10, 10));

	it.each(["7d", "30d", "90d"] as const)(
		"gives nothing for %s, whatever its days hold",
		(window) => {
			expect(monthProjection(window, days)).toBeNull();
		},
	);

	it("gives nothing for a custom range, even one that starts on the 1st", () => {
		expect(
			monthProjection({ from: "2026-09-01", to: "2026-09-10" }, days),
		).toBeNull();
	});
});
