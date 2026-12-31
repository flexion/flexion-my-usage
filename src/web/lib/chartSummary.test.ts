import { describe, expect, it } from "vitest";
import type { DayBucket } from "../../usage-payload";
import {
	binTable,
	dailySummary,
	dayPoints,
	distributionSummary,
	previousAverageLabel,
	seriesTable,
	thisPeriodAverageLabel,
	yesterdayByThisTimeLabel,
} from "./chartSummary";
import { dayDistribution } from "./distribution";
import { formatTokens } from "./formatters";
import type { SeriesRow } from "./modelStacks";

const money = (n: number) => `$${n.toFixed(2)}`;

const DAYS = [
	{ day: "2026-09-01", notionalCost: 1.5, tokens: 100 },
	{ day: "2026-09-02", notionalCost: 4, tokens: 900 },
	{ day: "2026-09-03", notionalCost: 4, tokens: 50 },
] as DayBucket[];

describe("dayPoints", () => {
	it("is each day's cost or tokens, in order", () => {
		expect(dayPoints(DAYS, "cost").map((p) => p.value)).toEqual([1.5, 4, 4]);
		expect(dayPoints(DAYS, "tokens")).toEqual([
			{ day: "2026-09-01", value: 100 },
			{ day: "2026-09-02", value: 900 },
			{ day: "2026-09-03", value: 50 },
		]);
	});
});

describe("thisPeriodAverageLabel", () => {
	it("is the average as the cost formatter prints it", () => {
		expect(thisPeriodAverageLabel(10, money)).toBe(
			"This period avg $10.00/day",
		);
	});

	it("is the token average for tokens", () => {
		expect(thisPeriodAverageLabel(1_200_000, formatTokens)).toBe(
			"This period avg 1.20M/day",
		);
	});

	it("says no day has completed when there is no average", () => {
		expect(thisPeriodAverageLabel(null, money)).toBe(
			"This period avg: no completed day yet",
		);
	});

	it("prints an average of zero as a figure, not as no day", () => {
		expect(thisPeriodAverageLabel(0, money)).toBe("This period avg $0.00/day");
	});
});

describe("previousAverageLabel", () => {
	it("is the previous total over the window's day count, as the cost formatter prints it", () => {
		expect(previousAverageLabel(37.2, 3, money)).toBe(
			"Prev period avg $12.40/day",
		);
	});

	it("is the token average for tokens", () => {
		expect(previousAverageLabel(3_600_000, 3, formatTokens)).toBe(
			"Prev period avg 1.20M/day",
		);
	});

	it("divides by however many days the window has", () => {
		expect(previousAverageLabel(30, 1, money)).toBe(
			"Prev period avg $30.00/day",
		);
		expect(previousAverageLabel(30, 30, money)).toBe(
			"Prev period avg $1.00/day",
		);
	});

	it("has nothing to say for a previous total of 0", () => {
		expect(previousAverageLabel(0, 7, money)).toBeNull();
	});
});

describe("yesterdayByThisTimeLabel", () => {
	it("names the part-day total as it is, not as a per-day average", () => {
		expect(yesterdayByThisTimeLabel(35, money)).toBe(
			"Yesterday by this time $35.00",
		);
		expect(yesterdayByThisTimeLabel(1_200_000, formatTokens)).toBe(
			"Yesterday by this time 1.20M",
		);
	});

	it("has nothing to say for a total of 0", () => {
		expect(yesterdayByThisTimeLabel(0, money)).toBeNull();
	});
});

describe("dailySummary", () => {
	it("names the title, stack, span, total and the earliest heaviest day", () => {
		expect(
			dailySummary("Daily Cost", "model", dayPoints(DAYS, "cost"), money),
		).toBe(
			"Daily Cost by model, 3 days from 2026-09-01 to 2026-09-03. Total $9.50, highest day 2026-09-02 at $4.00. The data table below has every figure.",
		);
	});

	it("leaves out the stack when there isn't one", () => {
		expect(
			dailySummary("Daily Tokens", null, dayPoints(DAYS, "tokens"), String),
		).toMatch(/^Daily Tokens, 3 days/);
	});

	it("names each average the chart's lines carry, in the words its legend uses", () => {
		expect(
			dailySummary("Daily Cost", "model", dayPoints(DAYS, "cost"), money, [
				"This period avg $3.17/day",
				"Prev period avg $12.40/day",
			]),
		).toBe(
			"Daily Cost by model, 3 days from 2026-09-01 to 2026-09-03. Total $9.50, highest day 2026-09-02 at $4.00. This period avg $3.17/day. Prev period avg $12.40/day. The data table below has every figure.",
		);
	});

	it("names only the averages it is given", () => {
		expect(
			dailySummary("Daily Cost", null, dayPoints(DAYS, "cost"), money, [
				"This period avg: no completed day yet",
			]),
		).toMatch(
			/\$4\.00\. This period avg: no completed day yet\. The data table below/,
		);
	});

	it("says one day plainly", () => {
		expect(
			dailySummary(
				"Daily Cost",
				null,
				[{ day: "2026-09-01", value: 2 }],
				money,
			),
		).toBe(
			"Daily Cost, 1 day, 2026-09-01. Total $2.00, highest day 2026-09-01 at $2.00. The data table below has every figure.",
		);
	});
});

describe("distributionSummary", () => {
	it("names the days counted, the median, the mean after it, p90 and heaviest day", () => {
		const dist = dayDistribution(DAYS, "cost") as NonNullable<
			ReturnType<typeof dayDistribution>
		>;
		expect(
			distributionSummary("Cost distribution by day", dist, "a cost", money),
		).toBe(
			"Cost distribution by day: a histogram of 3 days with a cost, median $4.00, mean $3.17, p90 $4.00, heaviest day 2026-09-02 at $4.00. The data table below has every bin.",
		);
	});

	it("says one day plainly", () => {
		const one = dayDistribution(
			[DAYS[0] as DayBucket],
			"tokens",
		) as NonNullable<ReturnType<typeof dayDistribution>>;
		expect(distributionSummary("T", one, "usage", String)).toMatch(
			/histogram of 1 day with usage/,
		);
	});
});

describe("seriesTable", () => {
	const rows: SeriesRow[] = [
		{ date: "2026-09-01", a: 1, b: 2 },
		{ date: "2026-09-02", a: 3 },
	];
	const label = (key: string) => key.toUpperCase();

	it("has the day, a column per key and their sum", () => {
		expect(seriesTable(rows, ["a", "b"], label, money, true)).toEqual({
			head: ["Day", "A", "B", "Total"],
			rows: [
				["2026-09-01", "$1.00", "$2.00", "$3.00"],
				["2026-09-02", "$3.00", "$0.00", "$3.00"],
			],
		});
	});

	it("leaves the sum out when asked", () => {
		expect(seriesTable(rows, ["a"], label, money, false)).toEqual({
			head: ["Day", "A"],
			rows: [
				["2026-09-01", "$1.00"],
				["2026-09-02", "$3.00"],
			],
		});
	});
});

describe("binTable", () => {
	it("pairs each range with its day count", () => {
		expect(binTable(["$0-$2", "$2-$4"], [2, 1], "Cost range")).toEqual({
			head: ["Cost range", "Days"],
			rows: [
				["$0-$2", "2"],
				["$2-$4", "1"],
			],
		});
	});
});
