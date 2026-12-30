// @vitest-environment jsdom
// Renders the real histogram - recharts included - in jsdom (ResponsiveContainer's
// initialDimension gives it a size to lay out against) and reads what it draws.
import {
	act,
	cleanup,
	fireEvent,
	render,
	screen,
	within,
} from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import type { DayBucket } from "../../usage-payload";
import { REFERENCE_COLOR } from "../lib/chartTheme";
import { DistributionSection } from "./DistributionSection";

// The measure is kept in the address (myusage-gow.73): every test starts from a bare one, on a
// fresh history entry, so a count of entries can see a push.
beforeEach(() => {
	window.history.pushState(null, "", "/");
});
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

	it("states the median, mean, p5, p90, p95, spread and heaviest day in words, in that order", () => {
		renderSection();
		expect(readout()).toEqual([
			"Median day $5.50",
			"Mean day $5.50",
			"p5 day $1.45",
			"p90 day $9.10",
			"p95 day $9.55",
			"Std dev $2.87",
			"Heaviest day 2026-09-10 $10.00",
		]);
	});

	it("reads a mean pulled up by one heavy day, over days with usage only", () => {
		// $1, $1, $1, $1 and $16: the median is $1, the mean $4 and the standard deviation $6.
		renderSection(costDays([1, 1, 1, 1, 16]));
		expect(readout()).toEqual([
			"Median day $1.00",
			"Mean day $4.00",
			"p5 day $1.00",
			"p90 day $10.00",
			"p95 day $13.00",
			"Std dev $6.00",
			"Heaviest day 2026-09-05 $16.00",
		]);
		// The same five days among a 30-day window's quiet ones: the mean is still $4.00, not
		// the $0.67 that dividing by every day of the window would give.
		cleanup();
		renderSection([
			...costDays([1, 1, 1, 1, 16]),
			...Array.from({ length: 25 }, (_, i) =>
				day(`2026-10-${String(i + 1).padStart(2, "0")}`, 0, 0),
			),
		]);
		expect(readout()[1]).toBe("Mean day $4.00");
		expect(readout()[5]).toBe("Std dev $6.00");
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

	it("draws a bar for each bin that holds days, with its count, and marks the median with the mean, and p90, over their bins", () => {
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
		// The mean ($5.50) is in the median's bin, so the two share a line.
		expect(labelX(container, "Median + Mean")).toBeCloseTo(xs[5] as number, 0);
		expect(labelX(container, "p90")).toBeCloseTo(xs[9] as number, 0);
	});

	it("keeps ranges that print alike apart: ten days of a fraction of a cent still draw ten bins and both lines (Median + Mean, p90)", () => {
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
		expect(labelX(container, "Median + Mean")).toBeCloseTo(xs[5] as number, 0);
		expect(labelX(container, "p90")).toBeCloseTo(xs[9] as number, 0);
	});

	it("draws a third dashed line at the mean, in its own bin when a heavy day pulls it off the median", () => {
		// $1, $1, $1, $1, $16 over five bins: median in the first, mean ($4) in the second, p90
		// ($10.00) in the fourth.
		const { container } = renderSection(costDays([1, 1, 1, 1, 16]));
		expect(container.querySelectorAll(".recharts-reference-line").length).toBe(
			3,
		);
		const xs = tickXs(container);
		expect(labelX(container, "Median")).toBeCloseTo(xs[0] as number, 0);
		expect(labelX(container, "Mean")).toBeCloseTo(xs[1] as number, 0);
		expect(labelX(container, "p90")).toBeCloseTo(xs[3] as number, 0);
		expect(
			container.querySelectorAll(
				".recharts-reference-line line[stroke-dasharray]",
			).length,
		).toBe(3);
	});

	it("draws the Mean line and its label in REFERENCE_COLOR, the colour held to 4.5:1 contrast", () => {
		const { container } = renderSection(costDays([1, 1, 1, 1, 16]));
		const label = [...container.querySelectorAll("text.recharts-label")].find(
			(t) => t.textContent === "Mean",
		);
		expect(label?.getAttribute("fill")).toBe(REFERENCE_COLOR);
		const strokes = [
			...container.querySelectorAll(".recharts-reference-line line"),
		].map((line) => line.getAttribute("stroke"));
		expect(strokes.filter((stroke) => stroke === REFERENCE_COLOR)).toHaveLength(
			1,
		);
	});

	it("draws one line, reading Median + p90, when those two share a bin and the mean does not", () => {
		const { container } = renderSection(
			costDays([1, 1, 1, 10, 10, 10, 10, 10, 10, 10]),
		);
		expect(container.querySelectorAll(".recharts-reference-line").length).toBe(
			2,
		);
		const xs = tickXs(container);
		expect(labelX(container, "Mean")).toBeCloseTo(xs[7] as number, 0);
		expect(labelX(container, "Median + p90")).toBeCloseTo(xs[9] as number, 0);
	});

	it("draws one line, reading Mean + p90, when those two share a bin and the median does not", () => {
		const { container } = renderSection(
			costDays([1, 1, 1, 1, 1, 1, 1, 1, 1, 50]),
		);
		expect(container.querySelectorAll(".recharts-reference-line").length).toBe(
			2,
		);
		const xs = tickXs(container);
		expect(labelX(container, "Median")).toBeCloseTo(xs[0] as number, 0);
		expect(labelX(container, "Mean + p90")).toBeCloseTo(xs[1] as number, 0);
	});

	it("draws one line, reading Median + Mean + p90, when all three share a bin", () => {
		const { container } = renderSection(
			costDays([1, 9, 10, 10, 10, 10, 10, 10, 10, 10]),
		);
		expect(container.querySelectorAll(".recharts-reference-line").length).toBe(
			1,
		);
		expect(labelX(container, "Median + Mean + p90")).toBeCloseTo(
			tickXs(container)[9] as number,
			0,
		);
		expect(screen.queryByText("Mean")).toBeNull();
	});

	it("draws one mark, reading Median + Mean + p90, for a single active day", () => {
		// One active day: its median, mean and p90 are the same day, in the same (only) bin.
		const { container } = renderSection([day("2026-09-01", 3, 5)]);
		expect(container.querySelectorAll(".recharts-reference-line").length).toBe(
			1,
		);
		const labels = [...container.querySelectorAll("text.recharts-label")]
			.map((t) => t.textContent)
			.filter((t) => t !== "1");
		expect(labels).toEqual(["Median + Mean + p90"]);
		expect(labelX(container, "Median + Mean + p90")).toBeCloseTo(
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
		// p5 and p95 sit on rounding ties here (1.45k, 9.55k); the recompute test below pins them.
		expect(readout().filter((figure) => !/^p(5|95) day/.test(figure))).toEqual([
			"Median day 5.5k",
			"Mean day 5.5k",
			"p90 day 9.1k",
			"Std dev 2.9k",
			"Heaviest day 2026-09-10 10.0k",
		]);
		const ticks = tickTexts(container);
		expect(ticks).toHaveLength(10);
		expect(ticks[0]).toBe("0-1.0k");
		expect(ticks[9]).toBe("9.0k-10.0k");
		fireEvent.click(screen.getByRole("button", { name: "Cost" }));
		expect(readout()[0]).toBe("Median day $5.50");
	});

	it("the Tokens toggle recomputes every figure from the days' tokens, not their cost", () => {
		// Costs $1 x4 and $16; tokens 2k x4 and 7k, so each figure differs between the measures.
		const days = costDays([1, 1, 1, 1, 16]).map((d, i) => ({
			...d,
			tokens: i < 4 ? 2000 : 7000,
		}));
		renderSection(days);
		expect(readout()[1]).toBe("Mean day $4.00");
		fireEvent.click(screen.getByRole("button", { name: "Tokens" }));
		expect(readout()).toEqual([
			"Median day 2.0k",
			"Mean day 3.0k",
			"p5 day 2.0k",
			"p90 day 5.0k",
			"p95 day 6.0k",
			"Std dev 2.0k",
			"Heaviest day 2026-09-05 7.0k",
		]);
		fireEvent.click(screen.getByRole("button", { name: "Cost" }));
		expect(readout()[5]).toBe("Std dev $6.00");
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

describe("DistributionSection: the measure kept in the address", () => {
	const at = (search: string) =>
		window.history.replaceState(null, "", `/${search}`);

	it("opens on the measure the address names", () => {
		at("?rank=tokens&dist=tokens");
		renderSection();
		expect(pressed("Tokens")).toBe("true");
		expect(pressed("Cost")).toBe("false");
		expect(
			screen.getByRole("heading", { name: "Tokens distribution by day" }),
		).toBeTruthy();
	});

	it("a click writes dist to the address on the same history entry, and every other parameter stays", () => {
		at("?window=7d&source=claude&rank=tokens&metric=tokens#distribution");
		renderSection();
		const entries = window.history.length;
		fireEvent.click(screen.getByRole("button", { name: "Tokens" }));
		expect(window.location.search).toBe(
			"?window=7d&source=claude&rank=tokens&metric=tokens&dist=tokens",
		);
		expect(window.location.hash).toBe("#distribution");
		expect(window.history.length).toBe(entries);
		expect(pressed("Tokens")).toBe("true");
		fireEvent.click(screen.getByRole("button", { name: "Cost" }));
		expect(window.location.search).toBe(
			"?window=7d&source=claude&rank=tokens&metric=tokens",
		);
		expect(window.history.length).toBe(entries);
	});

	it("a popstate alone moves the pressed toggle", () => {
		renderSection();
		expect(pressed("Cost")).toBe("true");
		at("?dist=tokens");
		act(() => {
			window.dispatchEvent(new PopStateEvent("popstate"));
		});
		expect(pressed("Tokens")).toBe("true");
		at("");
		act(() => {
			window.dispatchEvent(new PopStateEvent("popstate"));
		});
		expect(pressed("Cost")).toBe("true");
	});

	it("a value it does not know opens on Cost and leaves the address alone", () => {
		at("?dist=bogus&window=7d");
		const entries = window.history.length;
		renderSection();
		expect(pressed("Cost")).toBe("true");
		expect(window.location.search).toBe("?dist=bogus&window=7d");
		expect(window.history.length).toBe(entries);
	});

	it("a section mounted afresh (as the dashboard is at every window pick) opens on the measure chosen", () => {
		const first = renderSection();
		fireEvent.click(screen.getByRole("button", { name: "Tokens" }));
		first.unmount();
		renderSection();
		expect(pressed("Tokens")).toBe("true");
	});
});
