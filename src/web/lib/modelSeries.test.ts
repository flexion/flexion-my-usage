import { describe, expect, it } from "vitest";
import type { DayBucket } from "../../usage-payload";
import {
	daysUsed,
	heaviestDay,
	type ModelDay,
	modelSeries,
} from "./modelSeries";
import { bucket, DAYS, totals, WINDOW } from "./modelSeries.fixtures.js";

const OPUS = "p/claude-opus-4-1";
const HAIKU = "p/claude-haiku-4-5";
const SONNET_VERSIONS = ["p/claude-sonnet-4-5", "p/claude-sonnet-4"];

const figures = (series: ModelDay[]) =>
	series.map((d) => [d.day, d.notionalCost, d.tokens, d.responses]);

describe("modelSeries", () => {
	it("is one model's figures per day, in window order, and none of the other models'", () => {
		expect(figures(modelSeries(WINDOW, [OPUS]))).toEqual([
			["2026-08-30", 1, 100, 1],
			["2026-08-31", 0, 0, 0],
			["2026-09-01", 4, 400, 2],
			["2026-09-02", 0, 0, 0],
			["2026-09-03", 2, 200, 1],
		]);
		expect(figures(modelSeries(WINDOW, [HAIKU]))).toEqual([
			["2026-08-30", 0.25, 25, 1],
			["2026-08-31", 3, 300, 2],
			["2026-09-01", 0, 0, 0],
			["2026-09-02", 3, 500, 2],
			["2026-09-03", 0.25, 25, 1],
		]);
	});

	it("zero-fills a day the model has no entry on, so there is a point for every day of the window", () => {
		const series = modelSeries(WINDOW, [OPUS]);
		expect(series.map((d) => d.day)).toEqual(DAYS);
		expect(series[1]).toEqual({
			day: "2026-08-31",
			notionalCost: 0,
			tokens: 0,
			responses: 0,
		});
	});

	it("is all zeros across the window for a model that is not in it, and empty for no days", () => {
		const series = modelSeries(WINDOW, ["p/never-used"]);
		expect(series).toHaveLength(DAYS.length);
		expect(
			series.every((d) => d.notionalCost + d.tokens + d.responses === 0),
		).toBe(true);
		expect(modelSeries([], [OPUS])).toEqual([]);
	});

	it("sums a family's versions per day, zero-filling the days none of them has", () => {
		expect(figures(modelSeries(WINDOW, SONNET_VERSIONS))).toEqual([
			["2026-08-30", 0.75, 70, 2],
			["2026-08-31", 0.75, 70, 1],
			["2026-09-01", 1, 100, 1],
			["2026-09-02", 0.5, 40, 1],
			["2026-09-03", 0, 0, 0],
		]);
	});

	it("a family's series is its versions' series added up, whatever order they are given in", () => {
		const [a, b] = SONNET_VERSIONS as [string, string];
		const sum = modelSeries(WINDOW, [a]).map((d, i) => ({
			...d,
			notionalCost:
				d.notionalCost + (modelSeries(WINDOW, [b])[i] as ModelDay).notionalCost,
			tokens: d.tokens + (modelSeries(WINDOW, [b])[i] as ModelDay).tokens,
			responses:
				d.responses + (modelSeries(WINDOW, [b])[i] as ModelDay).responses,
		}));
		expect(modelSeries(WINDOW, [a, b])).toEqual(sum);
		expect(modelSeries(WINDOW, [b, a])).toEqual(sum);
	});

	it("tells one model id under two providers apart by key", () => {
		const days: DayBucket[] = [
			bucket("2026-09-01", [
				totals("same-id", [1, 10, 1]),
				{ ...totals("same-id", [5, 50, 5]), provider: "other" },
			]),
		];
		expect(figures(modelSeries(days, ["p/same-id"]))).toEqual([
			["2026-09-01", 1, 10, 1],
		]);
		expect(figures(modelSeries(days, ["other/same-id"]))).toEqual([
			["2026-09-01", 5, 50, 5],
		]);
	});

	it("leaves the days it was given as they were", () => {
		const before = JSON.stringify(WINDOW);
		modelSeries(WINDOW, SONNET_VERSIONS);
		expect(JSON.stringify(WINDOW)).toBe(before);
	});

	it("a model's days add up to its row's totals: the whole window's figures for it, no more", () => {
		const series = modelSeries(WINDOW, [HAIKU]);
		const sum = (pick: (d: ModelDay) => number) =>
			series.reduce((n, d) => n + pick(d), 0);
		expect(sum((d) => d.notionalCost)).toBe(6.5);
		expect(sum((d) => d.tokens)).toBe(850);
		expect(sum((d) => d.responses)).toBe(6);
	});
});

describe("daysUsed", () => {
	it("counts the days with a response, not the days the window has", () => {
		expect(daysUsed(modelSeries(WINDOW, [OPUS]))).toBe(3);
		expect(daysUsed(modelSeries(WINDOW, [HAIKU]))).toBe(4);
		expect(daysUsed(modelSeries(WINDOW, SONNET_VERSIONS))).toBe(4);
	});

	it("counts a day on which the model had responses but no cost (no rate)", () => {
		const days = [
			bucket("2026-09-01", [
				totals("free", [0, 300, 2], { unpricedTokens: 300 }),
			]),
			bucket("2026-09-02", []),
		];
		expect(daysUsed(modelSeries(days, ["p/free"]))).toBe(1);
	});

	it("is zero for a model with no usage, and for no series", () => {
		expect(daysUsed(modelSeries(WINDOW, ["p/never-used"]))).toBe(0);
		expect(daysUsed([])).toBe(0);
	});
});

describe("heaviestDay", () => {
	it("is the day with the most of the measure", () => {
		expect(heaviestDay(modelSeries(WINDOW, [OPUS]), "cost")).toEqual({
			day: "2026-09-01",
			notionalCost: 4,
			tokens: 400,
			responses: 2,
		});
		expect(heaviestDay(modelSeries(WINDOW, [OPUS]), "tokens")?.day).toBe(
			"2026-09-01",
		);
	});

	it("can differ between cost and tokens", () => {
		const series = modelSeries(WINDOW, [HAIKU]);
		expect(heaviestDay(series, "cost")?.day).toBe("2026-08-31");
		expect(heaviestDay(series, "tokens")?.day).toBe("2026-09-02");
	});

	it("is the earliest of equally heavy days", () => {
		// Haiku costs $3.00 on both 31 Aug and 2 Sep.
		expect(heaviestDay(modelSeries(WINDOW, [HAIKU]), "cost")?.day).toBe(
			"2026-08-31",
		);
		const flat = modelSeries(
			[
				bucket("2026-09-01", [totals("m", [2, 20, 1])]),
				bucket("2026-09-02", [totals("m", [2, 20, 1])]),
				bucket("2026-09-03", [totals("m", [2, 20, 1])]),
			],
			["p/m"],
		);
		expect(heaviestDay(flat, "cost")?.day).toBe("2026-09-01");
		expect(heaviestDay(flat, "tokens")?.day).toBe("2026-09-01");
	});

	it("is a family's heaviest day by its versions' sum", () => {
		// 30 Aug $0.75, 31 Aug $0.75, 1 Sep $1.00, 2 Sep $0.50.
		const series = modelSeries(WINDOW, SONNET_VERSIONS);
		expect(heaviestDay(series, "cost")?.day).toBe("2026-09-01");
		expect(heaviestDay(series, "tokens")?.day).toBe("2026-09-01");
	});

	it("is null when the measure is zero on every day, as cost is for a model with no rate", () => {
		const days = [
			bucket("2026-09-01", [
				totals("free", [0, 300, 1], { unpricedTokens: 300 }),
			]),
			bucket("2026-09-02", [
				totals("free", [0, 100, 1], { unpricedTokens: 100 }),
			]),
		];
		const series = modelSeries(days, ["p/free"]);
		expect(heaviestDay(series, "cost")).toBeNull();
		expect(heaviestDay(series, "tokens")?.day).toBe("2026-09-01");
		expect(heaviestDay([], "cost")).toBeNull();
	});
});
