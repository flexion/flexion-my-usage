import { describe, expect, it } from "vitest";
import { formatCurrency } from "./formatters";
import { monthProjection } from "./projection";
import { evenCosts, monthDays, sum } from "./projection.fixtures";

describe("monthProjection: month to date", () => {
	it("projects 18 days of a 31-day month: cost so far / days elapsed x days in the month", () => {
		// July 2026: 31 days. Seventeen days at $20 and one at $72.10 make $412.10 so far.
		const costs = [...evenCosts(17, 20), 72.1];
		const projection = monthProjection("mtd", monthDays(2026, 7, costs));
		expect(projection).not.toBeNull();
		expect(projection?.elapsedDays).toBe(18);
		expect(projection?.daysInMonth).toBe(31);
		expect(projection?.daysLeft).toBe(13);
		expect(projection?.costSoFar).toBeCloseTo(412.1, 6);
		expect(projection?.projected).toBeCloseTo((412.1 / 18) * 31, 6);
		expect(formatCurrency(projection?.projected ?? 0)).toBe("$709.73");
	});

	it("counts every day since the 1st as elapsed, a quiet one with no cost included", () => {
		const costs = [10, 0, 0, 20];
		const projection = monthProjection("mtd", monthDays(2026, 9, costs));
		expect(projection?.elapsedDays).toBe(4);
		expect(projection?.projected).toBeCloseTo((30 / 4) * 30, 6);
	});

	it("uses 29 days for February in a leap year", () => {
		const projection = monthProjection(
			"mtd",
			monthDays(2028, 2, evenCosts(10, 10)),
		);
		expect(projection?.daysInMonth).toBe(29);
		expect(projection?.daysLeft).toBe(19);
		expect(projection?.projected).toBeCloseTo((100 / 10) * 29, 6);
	});

	it("uses 28 days for February in a common year, and for a century year that is not a leap year", () => {
		for (const year of [2026, 2100]) {
			const projection = monthProjection(
				"mtd",
				monthDays(year, 2, evenCosts(10, 10)),
			);
			expect(projection?.daysInMonth, `${year}`).toBe(28);
			expect(projection?.daysLeft, `${year}`).toBe(18);
			expect(projection?.projected, `${year}`).toBeCloseTo((100 / 10) * 28, 6);
		}
	});

	it("uses 29 days for a century year that is a leap year", () => {
		const projection = monthProjection(
			"mtd",
			monthDays(2000, 2, evenCosts(1, 3)),
		);
		expect(projection?.daysInMonth).toBe(29);
	});

	it("projects the 1st as one day's cost for every day of the month", () => {
		const projection = monthProjection("mtd", monthDays(2026, 9, [5]));
		expect(projection?.elapsedDays).toBe(1);
		expect(projection?.daysInMonth).toBe(30);
		expect(projection?.daysLeft).toBe(29);
		expect(projection?.costSoFar).toBe(5);
		expect(projection?.projected).toBe(150);
	});

	it.each([
		["a 31-day month", 12, 31, 2026],
		["a 30-day month", 9, 30, 2026],
		["February in a leap year", 2, 29, 2028],
		["February in a common year", 2, 28, 2026],
	])(
		"on the last day of %s the projection is the cost so far, with 0 days left",
		(_name, month, length, year) => {
			const costs = [...evenCosts(length - 1, 3), 7.5];
			const projection = monthProjection("mtd", monthDays(year, month, costs));
			expect(projection?.elapsedDays).toBe(length);
			expect(projection?.daysInMonth).toBe(length);
			expect(projection?.daysLeft).toBe(0);
			expect(projection?.costSoFar).toBeCloseTo(sum(costs), 6);
			expect(projection?.projected).toBeCloseTo(sum(costs), 6);
		},
	);

	it("gives different projections for the same cost so far on different days of the month", () => {
		// $60 by the 10th and $60 by the 20th of September (30 days): $180 against $90.
		const early = monthProjection("mtd", monthDays(2026, 9, evenCosts(10, 6)));
		const late = monthProjection("mtd", monthDays(2026, 9, evenCosts(20, 3)));
		expect(early?.costSoFar).toBeCloseTo(60, 6);
		expect(late?.costSoFar).toBeCloseTo(60, 6);
		expect(early?.projected).toBeCloseTo((60 / 10) * 30, 6);
		expect(late?.projected).toBeCloseTo((60 / 20) * 30, 6);
		expect(early?.projected).not.toBeCloseTo(late?.projected ?? 0, 2);
		expect(formatCurrency(early?.projected ?? 0)).toBe(
			formatCurrency((60 / 10) * 30),
		);
		expect(formatCurrency(late?.projected ?? 0)).toBe(
			formatCurrency((60 / 20) * 30),
		);
	});

	it("gives nothing while the month has no cost, however many days have passed", () => {
		expect(
			monthProjection("mtd", monthDays(2026, 9, evenCosts(12, 0))),
		).toBeNull();
	});

	it("gives nothing when there are no days at all", () => {
		expect(monthProjection("mtd", [])).toBeNull();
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
