import { describe, expect, it } from "vitest";
import { dateAxis, MAX_AXIS_TICKS } from "./dateAxis";

/** `count` consecutive YYYY-MM-DD days from `start`, built in UTC so the test never depends on the zone. */
function daysFrom(start: string, count: number): string[] {
	const [y, m, d] = start.split("-").map(Number) as [number, number, number];
	return Array.from({ length: count }, (_, i) =>
		new Date(Date.UTC(y, m - 1, d + i)).toISOString().slice(0, 10),
	);
}

function labels(days: string[], maxTicks?: number): string[] {
	const axis = dateAxis(days, maxTicks);
	return axis.ticks.map(axis.format);
}

describe("dateAxis", () => {
	it("labels every day of a short window, naming the month on its first day", () => {
		const days = daysFrom("2026-09-01", 7);
		const axis = dateAxis(days);
		expect(axis.ticks).toEqual(days);
		expect(axis.ticks.map(axis.format)).toEqual([
			"Sep",
			"2",
			"3",
			"4",
			"5",
			"6",
			"7",
		]);
	});

	it("names the month and day on a window's first tick when that is not a month start", () => {
		expect(labels(daysFrom("2026-09-14", 3))).toEqual(["Sep 14", "15", "16"]);
	});

	it("thins a 30-day window to every third day", () => {
		const axis = dateAxis(daysFrom("2026-09-01", 30));
		expect(axis.ticks).toEqual([
			"2026-09-01",
			"2026-09-04",
			"2026-09-07",
			"2026-09-10",
			"2026-09-13",
			"2026-09-16",
			"2026-09-19",
			"2026-09-22",
			"2026-09-25",
			"2026-09-28",
		]);
		expect(axis.ticks.map(axis.format)).toEqual([
			"Sep",
			"4",
			"7",
			"10",
			"13",
			"16",
			"19",
			"22",
			"25",
			"28",
		]);
	});

	it("keeps a month boundary that falls between thinned days, and drops the day it would crowd", () => {
		// Sep 1 is the 12th bar: not on the every-third grid, and the grid's own Sep 2 is dropped.
		const axis = dateAxis(daysFrom("2026-08-21", 30));
		expect(axis.ticks).toEqual([
			"2026-08-21",
			"2026-08-24",
			"2026-08-27",
			"2026-08-30",
			"2026-09-01",
			"2026-09-05",
			"2026-09-08",
			"2026-09-11",
			"2026-09-14",
			"2026-09-17",
		]);
		expect(axis.ticks.map(axis.format)).toEqual([
			"Aug 21",
			"24",
			"27",
			"30",
			"Sep",
			"5",
			"8",
			"11",
			"14",
			"17",
		]);
	});

	it("keeps a 90-day window readable: every month named, other days thinned to every eighth", () => {
		const days = daysFrom("2026-07-01", 90);
		expect(labels(days)).toEqual([
			"Jul",
			"9",
			"17",
			"25",
			"Aug",
			"10",
			"18",
			"26",
			"Sep",
			"11",
			"19",
			"27",
		]);
	});

	it("keeps any 90-day window within the grid plus boundary ticks, with no two ticks crowded", () => {
		for (let offset = 0; offset < 365; offset++) {
			const days = daysFrom("2026-01-01", 455).slice(offset, offset + 90);
			const ticks = dateAxis(days).ticks;
			expect(ticks.length).toBeLessThanOrEqual(MAX_AXIS_TICKS + 3);
			const at = ticks.map((t) => days.indexOf(t));
			for (let i = 1; i < at.length; i++) {
				expect(
					(at[i] as number) - (at[i - 1] as number),
				).toBeGreaterThanOrEqual(4);
			}
		}
	});

	it("puts the year on January so a window crossing New Year says so", () => {
		expect(labels(daysFrom("2026-12-30", 6))).toEqual([
			"Dec 30",
			"31",
			"Jan 2027",
			"2",
			"3",
			"4",
		]);
	});

	it("takes the tick cap as a parameter", () => {
		const axis = dateAxis(daysFrom("2026-09-01", 10), 5);
		expect(axis.ticks.map(axis.format)).toEqual(["Sep", "3", "5", "7", "9"]);
	});
});
