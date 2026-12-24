// @vitest-environment jsdom
// Renders the real histogram - recharts included - in jsdom (ResponsiveContainer's
// initialDimension gives it a size to lay out against) and reads what it draws.
import {
	cleanup,
	fireEvent,
	render,
	screen,
	within,
} from "@testing-library/react";
import { afterEach, describe, expect, it } from "vitest";
import type { DayBucket } from "../../usage-payload";
import { DistributionSection } from "./DistributionSection";

afterEach(cleanup);

function day(date: string, notionalCost: number, tokens: number): DayBucket {
	return {
		day: date,
		byModel: {},
		bySource: {},
		notionalCost,
		tokens,
		responses: 1,
		tokenBuckets: {
			input: 0,
			output: 0,
			reasoning: 0,
			cacheRead: 0,
			cacheWrite: 0,
		},
	};
}

/** Days 2026-09-01.. costing `costs`, one each. */
function costDays(costs: number[]): DayBucket[] {
	return costs.map((cost, i) =>
		day(`2026-09-${String(i + 1).padStart(2, "0")}`, cost, 1),
	);
}

// Costs 1..10 dollars, tokens 1k..10k, plus a quiet day.
const DAYS: DayBucket[] = [
	...Array.from({ length: 10 }, (_, i) =>
		day(`2026-09-${String(i + 1).padStart(2, "0")}`, i + 1, (i + 1) * 1000),
	),
	day("2026-09-11", 0, 0),
];

function renderSection(days: DayBucket[] = DAYS, windowLabel = "Last 11 days") {
	return render(<DistributionSection days={days} windowLabel={windowLabel} />);
}

function pressed(name: string): string | null {
	return screen.getByRole("button", { name }).getAttribute("aria-pressed");
}

/** The readout's figures as "label value" pairs, e.g. "Median day $5.50". */
function readout(): string[] {
	return within(screen.getByRole("list", { name: "Day figures" }))
		.getAllByRole("listitem")
		.map((li) => li.textContent ?? "");
}

/** The chart's x-axis tick texts and x positions, one per bin. */
function tickTexts(container: HTMLElement): string[] {
	return [
		...container.querySelectorAll(
			".recharts-xAxis-tick-labels .recharts-cartesian-axis-tick-value",
		),
	].map((t) => t.textContent ?? "");
}

function tickXs(container: HTMLElement): number[] {
	return [
		...container.querySelectorAll(
			".recharts-xAxis-tick-labels .recharts-cartesian-axis-tick-value",
		),
	].map((t) => Number(t.getAttribute("x")));
}

/** The x of the reference line label reading `name`. */
function labelX(container: HTMLElement, name: string): number {
	const label = [...container.querySelectorAll("text.recharts-label")].find(
		(t) => t.textContent === name,
	);
	return Number(label?.getAttribute("x"));
}

/** The y of the label reading `text` (a mark's name or a bar's count). */
function labelY(container: HTMLElement, text: string): number {
	const label = [
		...container.querySelectorAll(
			"text.recharts-label, .recharts-label-list text",
		),
	].find((t) => t.textContent === text);
	return Number(label?.getAttribute("y"));
}

/** The size the section draws its labels at. */
const LABEL_FONT_SIZE = 11;

/** The bar count labels, left to right (empty bins draw none). */
function counts(container: HTMLElement): string[] {
	return [...container.querySelectorAll(".recharts-label-list text")].map(
		(t) => t.textContent ?? "",
	);
}

describe("DistributionSection", () => {
	it("opens on cost with the window named and a heading that says what is binned", () => {
		renderSection();
		expect(
			screen.getByRole("heading", { name: "Cost distribution by day" }),
		).toBeTruthy();
		expect(pressed("Cost")).toBe("true");
		expect(screen.getByText("Last 11 days")).toBeTruthy();
		expect(screen.getByText(/Notional: tokens x published rates/)).toBeTruthy();
	});

	it("states the median day, the p90 day and the heaviest day in words", () => {
		renderSection();
		expect(readout()).toEqual([
			"Median day $5.50",
			"p90 day $9.10",
			"Heaviest day 2026-09-10 $10.00",
		]);
	});

	it("says how many days it counted and that quiet days are left out", () => {
		renderSection();
		fireEvent.click(screen.getByRole("button", { name: "Tokens" }));
		expect(
			screen.getByText("10 days with usage; days with none are left out."),
		).toBeTruthy();
		cleanup();
		renderSection([day("2026-09-01", 3, 5)]);
		fireEvent.click(screen.getByRole("button", { name: "Tokens" }));
		expect(
			screen.getByText("1 day with usage; days with none are left out."),
		).toBeTruthy();
	});

	it("on Cost counts days with a cost, since a day on unpriced models has usage but no cost", () => {
		renderSection();
		expect(
			screen.getByText("10 days with a cost; days with none are left out."),
		).toBeTruthy();
		cleanup();
		renderSection([day("2026-09-01", 3, 5)]);
		expect(
			screen.getByText("1 day with a cost; days with none are left out."),
		).toBeTruthy();
		// A day with tokens but no cost is left out of the cost count, and counted for tokens.
		cleanup();
		renderSection([day("2026-09-01", 3, 5), day("2026-09-02", 0, 7)]);
		expect(
			screen.getByText("1 day with a cost; days with none are left out."),
		).toBeTruthy();
		fireEvent.click(screen.getByRole("button", { name: "Tokens" }));
		expect(
			screen.getByText("2 days with usage; days with none are left out."),
		).toBeTruthy();
	});

	it("draws a bar for each bin that holds days, with its count, and marks the median and p90 over their bins", () => {
		const { container } = renderSection();
		// Ten active days, $1 to $10, over ten $1 bins: the first bin is empty (no bar, no count)
		// and the last holds both $9 and $10.
		expect(container.querySelectorAll(".recharts-bar-rectangle").length).toBe(
			9,
		);
		expect(counts(container)).toEqual([
			"1",
			"1",
			"1",
			"1",
			"1",
			"1",
			"1",
			"1",
			"2",
		]);
		expect(container.querySelectorAll(".recharts-reference-line").length).toBe(
			2,
		);
		// The median ($5.50) falls in the $5-$6 bin, the sixth tick; p90 ($9.10) in the last.
		const xs = tickXs(container);
		expect(xs).toHaveLength(10);
		expect(labelX(container, "Median")).toBeCloseTo(xs[5] as number, 0);
		expect(labelX(container, "p90")).toBeCloseTo(xs[9] as number, 0);
	});

	it("keeps ranges that print alike apart: ten days of a fraction of a cent still draw ten bins and both marks", () => {
		// $0.002 to $0.02: the axis rounds several bins' edges to the same text, so a text-keyed
		// axis would fold them together and put the marks on the wrong bin.
		const { container } = renderSection(
			Array.from({ length: 10 }, (_, i) =>
				day(`2026-09-${String(i + 1).padStart(2, "0")}`, (i + 1) * 0.002, 1),
			),
		);
		const text = tickTexts(container);
		expect(text).toHaveLength(10);
		expect(new Set(text).size).toBeLessThan(10);
		const xs = tickXs(container);
		expect(new Set(xs).size).toBe(10);
		expect(container.querySelectorAll(".recharts-bar-rectangle").length).toBe(
			9,
		);
		expect(container.querySelectorAll(".recharts-reference-line").length).toBe(
			2,
		);
		expect(labelX(container, "Median")).toBeCloseTo(xs[5] as number, 0);
		expect(labelX(container, "p90")).toBeCloseTo(xs[9] as number, 0);
	});

	it("draws one mark, reading Median + p90, when both fall in the same bin", () => {
		// One active day: its median and p90 are the same day, in the same (only) bin.
		const { container } = renderSection([day("2026-09-01", 3, 5)]);
		expect(container.querySelectorAll(".recharts-reference-line").length).toBe(
			1,
		);
		const labels = [...container.querySelectorAll("text.recharts-label")]
			.map((t) => t.textContent)
			.filter((t) => t !== "1");
		expect(labels).toEqual(["Median + p90"]);
		expect(labelX(container, "Median + p90")).toBeCloseTo(
			tickXs(container)[0] as number,
			0,
		);
		// Not two marks, so nothing to read over the top of anything else.
		expect(screen.queryByText("p90")).toBeNull();
	});

	it("labels the axis with the bin ranges in dollars, in order", () => {
		const { container } = renderSection();
		expect(tickTexts(container)).toEqual([
			"$0.00-$1.00",
			"$1.00-$2.00",
			"$2.00-$3.00",
			"$3.00-$4.00",
			"$4.00-$5.00",
			"$5.00-$6.00",
			"$6.00-$7.00",
			"$7.00-$8.00",
			"$8.00-$9.00",
			"$9.00-$10.00",
		]);
	});

	it("keeps a mark's label clear of the count label of its bin, even when that bin's bar is the tallest", () => {
		// Eight days of $1 and two of $10: the median falls in the bin holding the eight, the
		// tallest bar, so its count label rises to the top of the plot, where a mark's label
		// would be drawn if it sat at the plot's edge.
		const { container } = renderSection(
			costDays([1, 1, 1, 1, 1, 1, 1, 1, 10, 10]),
		);
		const mark = labelY(container, "Median");
		const count = labelY(container, "8");
		expect(Math.abs(mark - count)).toBeGreaterThanOrEqual(LABEL_FONT_SIZE);
		expect(mark).toBeLessThan(count);
	});

	it("follows the Cost | Tokens toggle: the same days, binned and worded by tokens", () => {
		const { container } = renderSection();
		fireEvent.click(screen.getByRole("button", { name: "Tokens" }));
		expect(pressed("Tokens")).toBe("true");
		expect(
			screen.getByRole("heading", { name: "Tokens distribution by day" }),
		).toBeTruthy();
		expect(screen.getByText(/Tokens are counted, not billed/)).toBeTruthy();
		expect(readout()).toEqual([
			"Median day 5.5k",
			"p90 day 9.1k",
			"Heaviest day 2026-09-10 10.0k",
		]);
		const ticks = tickTexts(container);
		expect(ticks).toHaveLength(10);
		expect(ticks[0]).toBe("0-1.0k");
		expect(ticks[9]).toBe("9.0k-10.0k");
		fireEvent.click(screen.getByRole("button", { name: "Cost" }));
		expect(readout()[0]).toBe("Median day $5.50");
	});

	it("a window with no usage says so instead of drawing an empty chart", () => {
		const { container } = renderSection([
			day("2026-09-01", 0, 0),
			day("2026-09-02", 0, 0),
		]);
		expect(screen.getByText("No cost recorded in this window.")).toBeTruthy();
		expect(container.querySelector(".recharts-wrapper")).toBeNull();
		expect(screen.queryByRole("list", { name: "Day figures" })).toBeNull();
		fireEvent.click(screen.getByRole("button", { name: "Tokens" }));
		expect(screen.getByText("No usage recorded in this window.")).toBeTruthy();
	});

	it("on Cost, a window whose days have tokens but no cost says no cost, not no usage", () => {
		renderSection([day("2026-09-01", 0, 5), day("2026-09-02", 0, 7)]);
		expect(screen.getByText("No cost recorded in this window.")).toBeTruthy();
		expect(screen.queryByText("No usage recorded in this window.")).toBeNull();
		fireEvent.click(screen.getByRole("button", { name: "Tokens" }));
		expect(screen.queryByText("No cost recorded in this window.")).toBeNull();
		expect(screen.queryByRole("list", { name: "Day figures" })).toBeTruthy();
	});
});
