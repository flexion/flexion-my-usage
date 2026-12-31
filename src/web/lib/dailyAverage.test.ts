import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { DayPoint } from "./chartSummary";
import { localDay, periodAverage } from "./dailyAverage";

const point = (day: string, value: number): DayPoint => ({ day, value });

// A week to 2026-12-30: six days at 10 and today at 3.
const WEEK = [
	"2026-12-24",
	"2026-12-25",
	"2026-12-26",
	"2026-12-27",
	"2026-12-28",
	"2026-12-29",
].map((d) => point(d, 10));
const ENDING_TODAY = [...WEEK, point("2026-12-30", 3)];

describe("periodAverage", () => {
	it("is the mean over the completed days, today left out", () => {
		expect(periodAverage(ENDING_TODAY, "2026-12-30")).toBe(10);
	});

	it("counts today when the window ended before it", () => {
		expect(periodAverage(ENDING_TODAY, "2026-12-31")).toBe(63 / 7);
	});

	it("counts a completed day with no usage as a zero day", () => {
		expect(
			periodAverage(
				[point("2026-12-28", 0), point("2026-12-29", 6)],
				"2026-12-30",
			),
		).toBe(3);
	});

	it("is 0 when every completed day is quiet", () => {
		expect(periodAverage([point("2026-12-29", 0)], "2026-12-30")).toBe(0);
	});

	it("is null when no day has completed", () => {
		expect(periodAverage([point("2026-12-30", 4)], "2026-12-30")).toBeNull();
	});
});

describe("localDay", () => {
	// Pinned to a zone behind UTC, so a getUTC* implementation disagrees with the local calendar
	// for the late-evening case (on a UTC runner the two would coincide). The offset assertion
	// fails a runner that ignores TZ instead of passing vacuously. vi.stubEnv saves and restores
	// TZ: the web tsconfig has no Node types, so process.env isn't touched directly.
	beforeEach(() => {
		vi.stubEnv("TZ", "America/New_York");
		// 1 July is summer time in New York: four hours behind UTC.
		expect(new Date(2026, 6, 1, 12).getTimezoneOffset()).toBe(240);
	});
	afterEach(() => {
		vi.unstubAllEnvs();
	});

	it("is the local calendar day as YYYY-MM-DD, zero padded", () => {
		expect(localDay(new Date(2026, 0, 5, 23, 59))).toBe("2026-01-05");
		expect(localDay(new Date(2026, 11, 30, 0, 0))).toBe("2026-12-30");
	});
});
