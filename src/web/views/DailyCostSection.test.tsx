// @vitest-environment jsdom
// Renders the real chart - recharts included - in jsdom and drives it with real DOM events on
// the bars it draws. ResponsiveContainer's initialDimension gives it a size to lay out against,
// since jsdom has no layout engine to report one.
import {
	act,
	cleanup,
	fireEvent,
	render,
	screen,
	waitFor,
	within,
} from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { DayResponses } from "../../usage-day";
import type {
	DayBucket,
	ModelTotals,
	PeriodTotals,
	SourceTotals,
	TokenBuckets,
} from "../../usage-payload";
import { expectNoAxeViolations } from "../a11y.fixtures.js";
import { MONEY_AXIS_WIDTH, OTHER_COLOR, STACK_COLORS } from "../lib/chartTheme";
import { modelKey, modelLabeler } from "../lib/modelStacks";
import { neverLoadDay } from "../loadDay.fixtures.js";
import { pressMatchKey } from "../pressMatch.fixtures.js";
import { DailyCostSection, MAX_BAR_DAYS, RoundedBar } from "./DailyCostSection";

// The card's choices live in the page URL, which outlasts a test: every test starts at the bare one.
beforeEach(() => {
	window.history.replaceState(null, "", "/");
});
afterEach(cleanup);

function totals(
	model: string,
	notionalCost: number,
	tokens: number,
): ModelTotals {
	return {
		provider: "p",
		model,
		notionalCost,
		tokens,
		unpricedTokens: 0,
		responses: 1,
	};
}

function day(
	date: string,
	models: ModelTotals[],
	tokenBuckets?: Partial<TokenBuckets>,
	bySource: Record<string, SourceTotals> = {},
): DayBucket {
	const tokens = models.reduce((sum, m) => sum + m.tokens, 0);
	return {
		day: date,
		byModel: Object.fromEntries(models.map((m) => [modelKey(m), m])),
		bySource,
		notionalCost: models.reduce((sum, m) => sum + m.notionalCost, 0),
		tokens,
		responses: models.length,
		tokenBuckets: {
			input: tokens,
			output: 0,
			reasoning: 0,
			cacheRead: 0,
			cacheWrite: 0,
			...tokenBuckets,
		},
	};
}

// Three days: two models on the first, one on the second, nothing on the third.
const DAYS = [
	day("2026-09-01", [totals("alpha", 2, 100), totals("beta", 1, 900)], {
		input: 300,
		output: 200,
		cacheRead: 500,
	}),
	day("2026-09-02", [totals("alpha", 3, 50)], {
		input: 20,
		cacheWrite: 30,
		reasoning: 10,
	}),
	day("2026-09-03", []),
];

/** The window before this one, when a test is not about it: no usage at all. */
const NO_PREVIOUS: PeriodTotals = { notionalCost: 0, tokens: 0, responses: 0 };

function renderSection(
	days: DayBucket[] = DAYS,
	windowLabel = "Last 3 days",
	sources: string[] = [],
	previous: PeriodTotals = NO_PREVIOUS,
) {
	return render(
		<DailyCostSection
			days={days}
			previous={previous}
			sources={sources}
			labelFor={modelLabeler(days)}
			windowLabel={windowLabel}
			loadDay={neverLoadDay}
		/>,
	);
}

/** Every drawn bar segment, in recharts' own order (series by series, day by day). */
function barShapes(container: HTMLElement): Element[] {
	return [...container.querySelectorAll(".recharts-bar-rectangle")];
}

/** The Total chart's drawn bar paths (RoundedBar's output). */
function roundedPaths(container: HTMLElement): Element[] {
	return [...container.querySelectorAll(".recharts-bar-rectangle path")];
}

/** The legend's swatch colors, in legend order. */
function swatchesOf(legend: HTMLElement): (string | null)[] {
	return [...legend.querySelectorAll("[data-swatch]")].map((el) =>
		el.getAttribute("data-swatch"),
	);
}

/** Each bar layer's fill, in series order; a layer's drawn segments must all agree. */
function layerFills(container: HTMLElement): (string | null)[] {
	return [...container.querySelectorAll(".recharts-bar")].map((layer) => {
		const fills = new Set(
			[...layer.querySelectorAll(".recharts-bar-rectangle path")].map((p) =>
				p.getAttribute("fill"),
			),
		);
		expect(fills.size).toBe(1);
		return [...fills][0] as string | null;
	});
}

/** The x axis's drawn tick labels, left to right. */
function xTicks(container: HTMLElement): string[] {
	return [
		...container.querySelectorAll(
			".recharts-xAxis-tick-labels .recharts-cartesian-axis-tick-value",
		),
	].map((t) => t.textContent ?? "");
}

function pressed(name: string): string | null {
	return screen.getByRole("button", { name }).getAttribute("aria-pressed");
}

describe("DailyCostSection", () => {
	it("opens stacked by model, on cost, with a legend of the window's models", () => {
		const { container } = renderSection();
		expect(screen.getByRole("heading", { name: "Daily Cost" })).toBeTruthy();
		expect(pressed("By model")).toBe("true");
		expect(pressed("Cost")).toBe("true");
		expect(screen.getByText("Last 3 days")).toBeTruthy();
		const legend = screen.getByRole("list", { name: "Legend" });
		expect(
			within(legend)
				.getAllByRole("listitem")
				.map((li) => li.textContent),
		).toEqual(["alpha", "beta"]);
		// alpha on two days, beta on one; recharts skips a zero-height segment's shape.
		expect(barShapes(container).length).toBeGreaterThanOrEqual(3);
	});

	it("past 8 models, the smallest fold into Other: last in the legend, drawn in gray", () => {
		const nine = [
			day(
				"2026-09-01",
				Array.from({ length: 9 }, (_, i) => totals(`m${i + 1}`, i + 1, 1)),
			),
		];
		const { container } = renderSection(nine);
		const legend = screen.getByRole("list", { name: "Legend" });
		const items = within(legend)
			.getAllByRole("listitem")
			.map((li) => li.textContent);
		expect(items).toHaveLength(9);
		expect(items[0]).toBe("m9");
		expect(items.at(-1)).toBe("Other");
		expect(items).not.toContain("m1");
		// Other stacks at the bottom, so it's the first series recharts draws.
		const firstBar = container.querySelector(".recharts-bar-rectangle path");
		expect(firstBar?.getAttribute("fill")).toBe(OTHER_COLOR);
	});

	it("switches the title, caption and ranking to tokens", () => {
		renderSection();
		fireEvent.click(screen.getByRole("button", { name: "Tokens" }));
		expect(screen.getByRole("heading", { name: "Daily Tokens" })).toBeTruthy();
		expect(screen.getByText("Tokens are counted, not billed.")).toBeTruthy();
		expect(pressed("Tokens")).toBe("true");
		// beta has more tokens, so it now ranks first.
		const legend = screen.getByRole("list", { name: "Legend" });
		expect(within(legend).getAllByRole("listitem")[0]?.textContent).toBe(
			"beta",
		);
	});

	it("Total draws one rounded bar per day with usage, and drops the legend", () => {
		const { container } = renderSection();
		fireEvent.click(screen.getByRole("button", { name: "Total" }));
		expect(pressed("Total")).toBe("true");
		expect(screen.queryByRole("list", { name: "Legend" })).toBeNull();
		// Two days with cost; the empty third day draws no path at all.
		const paths = roundedPaths(container);
		expect(paths).toHaveLength(2);
		expect(paths[0]?.getAttribute("d")).toMatch(/^M[\d.]+,[\d.]+ L/);
	});

	it("clicking a bar opens that day's detail, and clicking it again closes it", () => {
		const { container } = renderSection();
		fireEvent.click(barShapes(container)[0] as Element);
		const detail = screen.getByRole("dialog", { name: "Usage on 2026-09-01" });
		expect(within(detail).getByText("alpha")).toBeTruthy();
		expect(
			screen.getByText(/click it again or press Escape to close/),
		).toBeTruthy();
		fireEvent.click(barShapes(container)[0] as Element);
		expect(screen.queryByRole("dialog", { name: /Usage on/ })).toBeNull();
	});

	it("a Total bar opens its day too, and the open day's bar changes color", () => {
		const { container } = renderSection();
		fireEvent.click(screen.getByRole("button", { name: "Total" }));
		const fills = () =>
			roundedPaths(container).map((p) => p.getAttribute("fill"));
		const [accent] = fills();
		expect(fills()).toEqual([accent, accent]);
		fireEvent.click(barShapes(container)[1] as Element);
		expect(
			screen.getByRole("dialog", { name: "Usage on 2026-09-02" }),
		).toBeTruthy();
		const [first, second] = fills();
		expect(first).toBe(accent);
		expect(second).not.toBe(accent);
	});

	it("the date input opens a day without a mouse, is bounded to the window, and clears", () => {
		renderSection();
		const input = screen.getByLabelText("Jump to day") as HTMLInputElement;
		expect(input.min).toBe("2026-09-01");
		expect(input.max).toBe("2026-09-03");
		fireEvent.change(input, { target: { value: "2026-09-03" } });
		const detail = screen.getByRole("dialog", { name: "Usage on 2026-09-03" });
		expect(within(detail).getByText("No usage on this day.")).toBeTruthy();
		expect(input.value).toBe("2026-09-03");
		fireEvent.change(input, { target: { value: "" } });
		expect(screen.queryByRole("dialog", { name: /Usage on/ })).toBeNull();
	});

	it("Escape closes the detail with focus still on the date input that opened it", () => {
		renderSection();
		const input = screen.getByLabelText("Jump to day") as HTMLInputElement;
		input.focus();
		fireEvent.change(input, { target: { value: "2026-09-01" } });
		// The input is also the drawer's fallback focus; stealing focus from it would break
		// typing a date (day-last locales) and arrow-stepping after one change.
		expect(document.activeElement).toBe(input);
		fireEvent.keyDown(document, { key: "Escape" });
		expect(screen.queryByRole("dialog")).toBeNull();
		expect(document.activeElement).toBe(input);
	});

	it("a bar click has no focusable opener, so focus goes to Close and closing puts it on the date input", () => {
		const { container } = renderSection();
		// Nothing in the chart takes focus, so a click on a bar leaves it on the page body.
		expect(document.activeElement).toBe(document.body);
		fireEvent.click(barShapes(container)[0] as Element);
		expect(document.activeElement).toBe(
			screen.getByRole("button", { name: "Close" }),
		);
		fireEvent.click(screen.getByRole("button", { name: "Close" }));
		expect(screen.queryByRole("dialog")).toBeNull();
		expect(document.activeElement).toBe(screen.getByLabelText("Jump to day"));
	});

	it("stepping the date input through several days keeps the drawer open and focus on the input", () => {
		renderSection();
		const input = screen.getByLabelText("Jump to day") as HTMLInputElement;
		input.focus();
		fireEvent.change(input, { target: { value: "2026-09-01" } });
		expect(document.activeElement).toBe(input);
		fireEvent.change(input, { target: { value: "2026-09-02" } });
		expect(
			screen.getByRole("dialog", { name: "Usage on 2026-09-02" }),
		).toBeTruthy();
		expect(document.activeElement).toBe(input);
		fireEvent.change(input, { target: { value: "2026-09-03" } });
		expect(
			screen.getByRole("dialog", { name: "Usage on 2026-09-03" }),
		).toBeTruthy();
		expect(document.activeElement).toBe(input);
	});

	it("closing while focus is on another control leaves focus there", () => {
		renderSection();
		const input = screen.getByLabelText("Jump to day") as HTMLInputElement;
		fireEvent.change(input, { target: { value: "2026-09-01" } });
		const tokens = screen.getByRole("button", { name: "Tokens" });
		tokens.focus();
		fireEvent.keyDown(document, { key: "Escape" });
		expect(screen.queryByRole("dialog")).toBeNull();
		expect(document.activeElement).toBe(tokens);
	});

	it("closing from the Close button with nothing else focused still lands on the date input", () => {
		renderSection();
		const input = screen.getByLabelText("Jump to day") as HTMLInputElement;
		fireEvent.change(input, { target: { value: "2026-09-01" } });
		fireEvent.click(screen.getByRole("button", { name: "Close" }));
		expect(document.activeElement).toBe(input);
	});

	it("reserves the drawer's width beside the page while open, so nothing sits under it", () => {
		const { container } = renderSection();
		expect(document.body.style.paddingRight).toBe("");
		fireEvent.click(barShapes(container)[0] as Element);
		expect(document.body.style.paddingRight).not.toBe("");
		fireEvent.click(barShapes(container)[0] as Element);
		expect(document.body.style.paddingRight).toBe("");
	});

	it("hovering a segment and leaving the chart both update without error", () => {
		const { container } = renderSection();
		fireEvent.mouseEnter(barShapes(container)[0] as Element);
		fireEvent.mouseLeave(
			container.querySelector(".recharts-wrapper") as Element,
		);
		expect(barShapes(container).length).toBeGreaterThan(0);
	});

	it("a window with no usage says so instead of drawing an empty chart", () => {
		const { container } = renderSection([day("2026-09-01", [])]);
		expect(screen.getByText("No usage recorded in this window.")).toBeTruthy();
		expect(container.querySelector(".recharts-wrapper")).toBeNull();
	});

	it("labels the x axis by calendar: the month named on its first day, other days by number", () => {
		const { container } = renderSection();
		expect(xTicks(container)).toEqual(["Sep", "2", "3"]);
	});

	it("thins a 30-day axis and names the month boundary instead of crowding every date", () => {
		const month = Array.from({ length: 30 }, (_, i) =>
			day(`2026-09-${String(i + 1).padStart(2, "0")}`, [totals("alpha", 1, 1)]),
		);
		const { container } = renderSection(month, "Last 30 days");
		expect(xTicks(container)).toEqual([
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

	it("thins the axis on the Total chart the same way", () => {
		const month = Array.from({ length: 30 }, (_, i) =>
			day(`2026-09-${String(i + 1).padStart(2, "0")}`, [totals("alpha", 1, 1)]),
		);
		const { container } = renderSection(month, "Last 30 days");
		fireEvent.click(screen.getByRole("button", { name: "Total" }));
		expect(xTicks(container)).toHaveLength(10);
		expect(xTicks(container)[0]).toBe("Sep");
	});

	it("Total in Tokens mode stacks each day by token bucket, with a legend of the buckets in use", () => {
		const { container } = renderSection();
		fireEvent.click(screen.getByRole("button", { name: "Tokens" }));
		fireEvent.click(screen.getByRole("button", { name: "Total" }));
		const legend = screen.getByRole("list", { name: "Legend" });
		expect(
			within(legend)
				.getAllByRole("listitem")
				.map((li) => li.textContent),
		).toEqual(["Input", "Output", "Cache read", "Cache write", "Reasoning"]);
		// Day one: input, output, cache read. Day two: input, cache write, reasoning. Day three is empty.
		expect(barShapes(container).length).toBeGreaterThanOrEqual(6);
		// Each series' bar layer is drawn in the legend swatch at the same position, not the single
		// accent bar's color.
		expect(new Set(swatchesOf(legend)).size).toBe(5);
		expect(layerFills(container)).toEqual(swatchesOf(legend));
	});

	it("colors a window without cache buckets by active rank, bar layer matching legend swatch", () => {
		const noCache = [
			day("2026-09-01", [totals("alpha", 1, 100)], {
				input: 60,
				output: 30,
				reasoning: 10,
			}),
		];
		const { container } = renderSection(noCache);
		fireEvent.click(screen.getByRole("button", { name: "Tokens" }));
		fireEvent.click(screen.getByRole("button", { name: "Total" }));
		const legend = screen.getByRole("list", { name: "Legend" });
		expect(
			within(legend)
				.getAllByRole("listitem")
				.map((li) => li.textContent),
		).toEqual(["Input", "Output", "Reasoning"]);
		const swatches = swatchesOf(legend);
		expect(new Set(swatches).size).toBe(3);
		const fills = layerFills(container);
		expect(fills).toEqual(swatches);
		expect(fills[2]).toBe(swatches[2]);
	});

	it("a bucket-stack segment opens its day's detail, and clicking it again closes it", () => {
		const { container } = renderSection();
		fireEvent.click(screen.getByRole("button", { name: "Tokens" }));
		fireEvent.click(screen.getByRole("button", { name: "Total" }));
		fireEvent.click(barShapes(container)[0] as Element);
		expect(
			screen.getByRole("dialog", { name: "Usage on 2026-09-01" }),
		).toBeTruthy();
		fireEvent.click(barShapes(container)[0] as Element);
		expect(screen.queryByRole("dialog", { name: /Usage on/ })).toBeNull();
	});

	it("a window with tokens but no price says no usage in Cost mode, and stacks buckets in Tokens", () => {
		const unpriced = [
			day("2026-09-01", [totals("free", 0, 500)], { input: 500 }),
		];
		const { container } = renderSection(unpriced);
		fireEvent.click(screen.getByRole("button", { name: "Total" }));
		expect(screen.getByText("No usage recorded in this window.")).toBeTruthy();
		expect(container.querySelector(".recharts-wrapper")).toBeNull();
		fireEvent.click(screen.getByRole("button", { name: "Tokens" }));
		expect(screen.queryByText("No usage recorded in this window.")).toBeNull();
		const legend = screen.getByRole("list", { name: "Legend" });
		expect(
			within(legend)
				.getAllByRole("listitem")
				.map((li) => li.textContent),
		).toEqual(["Input"]);
		expect(barShapes(container)).toHaveLength(1);
	});
});

describe("DailyCostSection pie view", () => {
	/** The share list's rows as "label value percent", in list order. */
	function shareRows(name: string): string[] {
		return within(screen.getByRole("list", { name }))
			.getAllByRole("listitem")
			.map((li) => li.textContent ?? "");
	}

	function sectorFills(container: HTMLElement): (string | null)[] {
		return [...container.querySelectorAll(".recharts-pie-sector path")].map(
			(p) => p.getAttribute("fill"),
		);
	}

	it("opens on Bars: the toggle is there, no pie is drawn", () => {
		const { container } = renderSection();
		expect(pressed("Bars")).toBe("true");
		expect(pressed("Pie")).toBe("false");
		expect(container.querySelector(".recharts-pie")).toBeNull();
		expect(screen.queryByRole("list", { name: /^Share of/ })).toBeNull();
	});

	it("Pie swaps the bars and legend for a pie and a list, and Bars swaps back", () => {
		const { container } = renderSection();
		fireEvent.click(screen.getByRole("button", { name: "Pie" }));
		expect(pressed("Pie")).toBe("true");
		expect(container.querySelector(".recharts-pie")).not.toBeNull();
		expect(container.querySelector(".recharts-bar")).toBeNull();
		expect(screen.queryByRole("list", { name: "Legend" })).toBeNull();
		expect(screen.queryByText(/Click a bar/)).toBeNull();
		fireEvent.click(screen.getByRole("button", { name: "Bars" }));
		expect(container.querySelector(".recharts-pie")).toBeNull();
		expect(screen.getByRole("list", { name: "Legend" })).toBeTruthy();
		expect(screen.getByText(/Click a bar/)).toBeTruthy();
	});

	it("lists each model's cost and share of the window, in the bars' colors", () => {
		const { container } = renderSection();
		// Each model's color as the Bars legend shows it, read before switching.
		const legendSwatch = (model: string) =>
			within(screen.getByRole("list", { name: "Legend" }))
				.getAllByRole("listitem")
				.find((li) => li.textContent === model)
				?.querySelector("[data-swatch]")
				?.getAttribute("data-swatch");
		const alpha = legendSwatch("alpha");
		const beta = legendSwatch("beta");
		expect(alpha).toBeTruthy();
		expect(beta).toBeTruthy();
		expect(alpha).not.toBe(beta);

		fireEvent.click(screen.getByRole("button", { name: "Pie" }));
		// alpha: 2 + 3 = $5.00 of $6.00; beta: $1.00.
		expect(shareRows("Share of cost by model")).toEqual([
			"alpha$5.0083.3%",
			"beta$1.0016.7%",
		]);
		const listSwatches = [
			...screen
				.getByRole("list", { name: "Share of cost by model" })
				.querySelectorAll("[data-swatch]"),
		].map((el) => el.getAttribute("data-swatch"));
		expect(listSwatches).toEqual([alpha, beta]);
		expect(sectorFills(container)).toEqual([alpha, beta]);
	});

	it("a model with tokens but no price is left out of the cost pie and kept in the tokens pie", () => {
		const days = [
			day("2026-09-01", [totals("alpha", 2, 100), totals("free", 0, 500)]),
		];
		const { container } = renderSection(days);
		fireEvent.click(screen.getByRole("button", { name: "Pie" }));
		expect(shareRows("Share of cost by model")).toEqual(["alpha$2.00100.0%"]);
		expect(sectorFills(container)).toHaveLength(1);
		fireEvent.click(screen.getByRole("button", { name: "Tokens" }));
		expect(shareRows("Share of tokens by model")).toEqual([
			"free50083.3%",
			"alpha10016.7%",
		]);
		expect(sectorFills(container)).toHaveLength(2);
	});

	it("an open day's detail stays open under Pie, and Jump to day opens one there", () => {
		renderSection();
		fireEvent.change(screen.getByLabelText("Jump to day"), {
			target: { value: "2026-09-01" },
		});
		fireEvent.click(screen.getByRole("button", { name: "Pie" }));
		expect(
			screen.getByRole("dialog", { name: "Usage on 2026-09-01" }),
		).toBeTruthy();
		fireEvent.change(screen.getByLabelText("Jump to day"), {
			target: { value: "2026-09-02" },
		});
		expect(
			screen.getByRole("dialog", { name: "Usage on 2026-09-02" }),
		).toBeTruthy();
		expect(
			screen.queryByRole("dialog", { name: "Usage on 2026-09-01" }),
		).toBeNull();
	});

	it("Tokens mode uses token totals, which re-rank the models", () => {
		const { container } = renderSection();
		fireEvent.click(screen.getByRole("button", { name: "Pie" }));
		fireEvent.click(screen.getByRole("button", { name: "Tokens" }));
		// beta: 900 tokens; alpha: 100 + 50 = 150 of 1,050.
		expect(shareRows("Share of tokens by model")).toEqual([
			"beta90085.7%",
			"alpha15014.3%",
		]);
		expect(sectorFills(container)).toHaveLength(2);
	});

	it("past 8 models, the rest are one gray Other slice, last in the list even when biggest", () => {
		// m1..m16 cost 1..16: the 8 folded (m1..m8) sum to $36, more than any named model.
		const sixteen = [
			day(
				"2026-09-01",
				Array.from({ length: 16 }, (_, i) => totals(`m${i + 1}`, i + 1, 1)),
			),
		];
		const { container } = renderSection(sixteen);
		fireEvent.click(screen.getByRole("button", { name: "Pie" }));
		const rows = shareRows("Share of cost by model");
		expect(rows).toHaveLength(9);
		expect(rows[0]).toMatch(/^m16\$16\.00/);
		expect(rows.at(-1)).toMatch(/^Other\$36\.00/);
		expect(sectorFills(container).at(-1)).toBe(OTHER_COLOR);
	});

	it("Total has no Bars | Pie toggle and draws bars, even after choosing Pie", () => {
		const { container } = renderSection();
		fireEvent.click(screen.getByRole("button", { name: "Pie" }));
		fireEvent.click(screen.getByRole("button", { name: "Total" }));
		expect(screen.queryByRole("group", { name: "Chart" })).toBeNull();
		expect(container.querySelector(".recharts-pie")).toBeNull();
		expect(roundedPaths(container)).toHaveLength(2);
		// By model again: the choice was kept.
		fireEvent.click(screen.getByRole("button", { name: "By model" }));
		expect(pressed("Pie")).toBe("true");
		expect(container.querySelector(".recharts-pie")).not.toBeNull();
	});

	it("an empty window shows the empty message, not an empty pie", () => {
		const { container } = renderSection([day("2026-09-01", [])]);
		fireEvent.click(screen.getByRole("button", { name: "Pie" }));
		expect(screen.getByText("No usage recorded in this window.")).toBeTruthy();
		expect(container.querySelector(".recharts-pie")).toBeNull();
	});
});

describe("DailyCostSection caption", () => {
	it("names the window it was given, not a count of its days", () => {
		renderSection(DAYS, "Month to date");
		expect(screen.getByText("Month to date")).toBeTruthy();
		expect(screen.queryByText(/^Last \d+ days$/)).toBeNull();
	});
});

describe("RoundedBar", () => {
	it("draws a path with rounded top corners, radius capped at 3", () => {
		const { container } = render(
			<svg role="img" aria-label="bar">
				<RoundedBar x={10} y={20} width={8} height={40} fill="#fff" />
			</svg>,
		);
		const d = container.querySelector("path")?.getAttribute("d");
		expect(d).toBe("M10,60 L10,23 Q10,20 13,20 L15,20 Q18,20 18,23 L18,60 Z");
	});

	it("shrinks the radius for a bar shorter than 3", () => {
		const { container } = render(
			<svg role="img" aria-label="bar">
				<RoundedBar x={0} y={0} width={10} height={2} />
			</svg>,
		);
		expect(container.querySelector("path")?.getAttribute("d")).toContain(
			"L0,2 Q0,0 2,0",
		);
	});

	it("draws nothing for an empty (zero-height) or unsized bar", () => {
		const { container } = render(
			<svg role="img" aria-label="bar">
				<RoundedBar x={0} y={0} width={10} height={0} />
				<RoundedBar />
			</svg>,
		);
		expect(container.querySelector("path")).toBeNull();
	});
});

describe("DailyCostSection: By source", () => {
	const ALL_SOURCES = ["opencode", "claude", "codex"];
	const src = (notionalCost: number, tokens: number): SourceTotals => ({
		notionalCost,
		tokens,
		responses: 1,
	});
	// Claude Code and Codex in the window; opencode is present on the machine but quiet here.
	const BY_SOURCE_DAYS = [
		day(
			"2026-09-01",
			[totals("alpha", 3, 100), totals("beta", 1, 900)],
			undefined,
			{ claude: src(3, 100), codex: src(1, 900) },
		),
		day("2026-09-02", [totals("alpha", 2, 50)], undefined, {
			claude: src(2, 50),
		}),
		day("2026-09-03", []),
	];

	function renderBySource(tokens = false) {
		const view = renderSection(BY_SOURCE_DAYS, "Last 3 days", ALL_SOURCES);
		fireEvent.click(screen.getByRole("button", { name: "By source" }));
		if (tokens) fireEvent.click(screen.getByRole("button", { name: "Tokens" }));
		return view;
	}

	function legendItems(): string[] {
		return within(screen.getByRole("list", { name: "Legend" }))
			.getAllByRole("listitem")
			.map((li) => li.textContent ?? "");
	}

	it("offers By source beside Total and By model, and opens on By model", () => {
		renderSection(BY_SOURCE_DAYS, "Last 3 days", ALL_SOURCES);
		const group = screen.getByRole("group", { name: "Stack" });
		expect(
			within(group)
				.getAllByRole("button")
				.map((b) => b.textContent),
		).toEqual(["Total", "By model", "By source"]);
		expect(pressed("By model")).toBe("true");
		expect(pressed("By source")).toBe("false");
	});

	it("By source stacks by source: a legend of the sources in use, named as people say them", () => {
		const { container } = renderBySource();
		expect(pressed("By source")).toBe("true");
		expect(legendItems()).toEqual(["Claude Code", "Codex"]);
		// Two series drawn, one layer per source; the models are gone from the chart.
		expect(container.querySelectorAll(".recharts-bar").length).toBe(2);
		expect(screen.queryByText("alpha")).toBeNull();
	});

	it("keeps each source's color whatever else is in the window: its rank among all the sources", () => {
		const { container } = renderBySource();
		const legend = screen.getByRole("list", { name: "Legend" });
		// opencode is first of the three, so Claude Code and Codex take the second and third hues even
		// though opencode has nothing here.
		expect(swatchesOf(legend)).toEqual([STACK_COLORS[1], STACK_COLORS[2]]);
		expect(layerFills(container)).toEqual(swatchesOf(legend));
	});

	it("Tokens mode stacks the same sources by their token counts", () => {
		const { container } = renderBySource(true);
		expect(screen.getByRole("heading", { name: "Daily Tokens" })).toBeTruthy();
		expect(legendItems()).toEqual(["Claude Code", "Codex"]);
		expect(container.querySelectorAll(".recharts-bar").length).toBe(2);
		// The pie ranks by tokens here, not cost: Codex (900) leads Claude Code (150), the reverse
		// of Cost mode.
		fireEvent.click(screen.getByRole("button", { name: "Pie" }));
		const list = screen.getByRole("list", {
			name: "Share of tokens by source",
		});
		expect(
			within(list)
				.getAllByRole("listitem")
				.map((li) => li.textContent),
		).toEqual(["Codex90085.7%", "Claude Code15014.3%"]);
	});

	it("hovering a source's bar names the source as people say it in the tooltip", async () => {
		const { container } = renderBySource();
		fireEvent.mouseEnter(barShapes(container)[0] as Element);
		fireEvent.mouseMove(
			container.querySelector(".recharts-wrapper") as Element,
			{ clientX: 150, clientY: 100 },
		);
		await waitFor(() =>
			expect(
				container.querySelector(".recharts-tooltip-wrapper")?.textContent,
			).toContain("Claude Code"),
		);
	});

	it("Pie leaves out a source with no cost, as the bars and legend do", () => {
		// Codex answered, but none of it is priced: $0.00 in Cost mode, 5 tokens in Tokens mode.
		renderSection(
			[
				day("2026-09-01", [totals("alpha", 3, 100)], undefined, {
					claude: src(3, 100),
					codex: src(0, 5),
				}),
			],
			"Last 1 days",
			ALL_SOURCES,
		);
		fireEvent.click(screen.getByRole("button", { name: "By source" }));
		expect(legendItems()).toEqual(["Claude Code"]);
		fireEvent.click(screen.getByRole("button", { name: "Pie" }));
		const list = screen.getByRole("list", { name: "Share of cost by source" });
		expect(
			within(list)
				.getAllByRole("listitem")
				.map((li) => li.textContent),
		).toEqual(["Claude Code$3.00100.0%"]);
	});

	it("clicking a source's bar opens that day's detail", () => {
		const { container } = renderBySource();
		fireEvent.click(barShapes(container)[0] as Element);
		expect(
			screen.getByRole("dialog", { name: "Usage on 2026-09-01" }),
		).toBeTruthy();
	});

	it("the Bars | Pie toggle is there, and Pie lists each source's cost and share in the bars' colors", () => {
		const { container } = renderBySource();
		const legend = screen.getByRole("list", { name: "Legend" });
		const bars = swatchesOf(legend);
		fireEvent.click(screen.getByRole("button", { name: "Pie" }));
		expect(screen.queryByRole("list", { name: "Legend" })).toBeNull();
		// Claude Code: 3 + 2 = $5.00 of $6.00; Codex: $1.00.
		const list = screen.getByRole("list", { name: "Share of cost by source" });
		expect(
			within(list)
				.getAllByRole("listitem")
				.map((li) => li.textContent),
		).toEqual(["Claude Code$5.0083.3%", "Codex$1.0016.7%"]);
		expect(
			[...list.querySelectorAll("[data-swatch]")].map((el) =>
				el.getAttribute("data-swatch"),
			),
		).toEqual(bars);
		expect(
			[...container.querySelectorAll(".recharts-pie-sector path")].map((p) =>
				p.getAttribute("fill"),
			),
		).toEqual(bars);
	});

	it("Total drops the source stack and its toggle, and By model brings the models back", () => {
		const { container } = renderBySource();
		fireEvent.click(screen.getByRole("button", { name: "Total" }));
		expect(screen.queryByRole("button", { name: "Pie" })).toBeNull();
		expect(screen.queryByRole("list", { name: "Legend" })).toBeNull();
		fireEvent.click(screen.getByRole("button", { name: "By model" }));
		expect(legendItems()).toEqual(["alpha", "beta"]);
		expect(container.querySelectorAll(".recharts-bar").length).toBe(2);
	});

	it("a window with no usage still says so under By source", () => {
		renderSection([day("2026-09-01", [])], "Last 1 days", ALL_SOURCES);
		fireEvent.click(screen.getByRole("button", { name: "By source" }));
		expect(screen.getByText("No usage recorded in this window.")).toBeTruthy();
	});
});

// A long window (myusage-gow.29): past MAX_BAR_DAYS the stacks are drawn as areas, one path per
// stack, instead of a bar per day per stack - a year of 1.8 px bars is no target to click, and
// thousands of them are what made a heavy year slow to draw.
describe("DailyCostSection: a window too long for bars", () => {
	/** `count` days from 2026-01-01, each with two models and two sources. */
	function longWindow(count: number): DayBucket[] {
		return Array.from({ length: count }, (_, i) => {
			const date = new Date(2026, 0, 1 + i);
			const label = `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, "0")}-${String(date.getDate()).padStart(2, "0")}`;
			return day(
				label,
				[totals("alpha", 1 + (i % 5), 100), totals("beta", 2, 300)],
				{ input: 100, output: 300 },
				{
					claude: { notionalCost: 1 + (i % 5), tokens: 100, responses: 1 },
					codex: { notionalCost: 2, tokens: 300, responses: 1 },
				},
			);
		});
	}
	const LONG = longWindow(MAX_BAR_DAYS + 1);
	const draw = (days: DayBucket[]) =>
		renderSection(days, `Last ${days.length} days`, ["claude", "codex"]);
	const areas = (container: HTMLElement) =>
		container.querySelectorAll(".recharts-area").length;
	const bars = (container: HTMLElement) => barShapes(container).length;

	it("draws a stacked area per model, and no bar", () => {
		const { container } = draw(LONG);
		expect(areas(container)).toBe(2);
		expect(bars(container)).toBe(0);
		const legend = screen.getByRole("list", { name: "Legend" });
		expect(
			within(legend)
				.getAllByRole("listitem")
				.map((li) => li.textContent),
		).toEqual(["alpha", "beta"]);
		// What the chart says, and the table behind it, are of every day, as for bars.
		expect(
			screen.getByRole("img", {
				name: new RegExp(
					`^Daily Cost by model, ${LONG.length} days from 2026-01-01`,
				),
			}),
		).toBeTruthy();
	});

	it("fills each area with its model's color, in the legend's order", () => {
		const { container } = draw(LONG);
		const fills = [...container.querySelectorAll(".recharts-area-area")].map(
			(p) => p.getAttribute("fill"),
		);
		// Drawn bottom to top, each in the color its legend swatch shows, in the legend's order.
		const swatches = swatchesOf(screen.getByRole("list", { name: "Legend" }));
		expect(new Set(swatches).size).toBe(2);
		expect(fills).toEqual(swatches);
	});

	it("draws one bar per day, not areas, up to MAX_BAR_DAYS days", () => {
		const { container } = draw(longWindow(MAX_BAR_DAYS));
		expect(areas(container)).toBe(0);
		expect(bars(container)).toBeGreaterThan(0);
	});

	it("draws areas by source and by token type too, and the Total chart stays bars", () => {
		const { container } = draw(LONG);
		fireEvent.click(screen.getByRole("button", { name: "By source" }));
		expect(areas(container)).toBe(2);
		expect(bars(container)).toBe(0);
		fireEvent.click(screen.getByRole("button", { name: "Total" }));
		fireEvent.click(screen.getByRole("button", { name: "Tokens" }));
		expect(areas(container)).toBe(2);
		expect(bars(container)).toBe(0);
		// Cost, Total: one series of rounded bars, drawn as before.
		fireEvent.click(screen.getByRole("button", { name: "Cost" }));
		expect(areas(container)).toBe(0);
		expect(bars(container)).toBe(LONG.length);
	});

	it("says to click a day in the chart where there are no bars to click", () => {
		renderSection(LONG, "Last 121 days", ["claude", "codex"]);
		expect(
			screen.getByText(
				"Click a day in the chart, or pick a day with Jump to day, to see that day's models.",
			),
		).toBeTruthy();
		expect(screen.queryByText(/Click a bar/)).toBeNull();
	});

	it("opens a day from the date input, as with bars", () => {
		renderSection(LONG, "Last 121 days", ["claude", "codex"]);
		fireEvent.change(screen.getByLabelText("Jump to day"), {
			target: { value: "2026-02-10" },
		});
		expect(
			screen.getByRole("dialog", { name: "Usage on 2026-02-10" }),
		).toBeTruthy();
	});

	it("opens nothing when the chart is clicked with no day under the cursor", () => {
		const { container } = draw(LONG);
		fireEvent.click(container.querySelector(".recharts-wrapper") as Element, {
			clientX: 150,
			clientY: 100,
		});
		expect(screen.queryByRole("dialog")).toBeNull();
		// Nor is a day picked behind it: no "Showing" line, and the picker is as empty as it was.
		expect(screen.queryByText(/Showing/)).toBeNull();
		expect(
			(screen.getByLabelText("Jump to day") as HTMLInputElement).value,
		).toBe("");
	});

	it("opens the day under the cursor when the chart is clicked, and clicking it again closes it", async () => {
		const { container } = draw(LONG);
		const wrapper = () =>
			container.querySelector(".recharts-wrapper") as Element;
		// The day under the cursor is read from the tooltip, so the test does not depend on how wide
		// the y axis is.
		const hovered = () =>
			container
				.querySelector(".recharts-tooltip-wrapper")
				?.textContent?.match(/\d{4}-\d{2}-\d{2}/)?.[0];
		const click = async (clientX: number, before?: string) => {
			fireEvent.mouseMove(wrapper(), { clientX, clientY: 100 });
			await waitFor(() => {
				expect(hovered()).toBeTruthy();
				expect(hovered()).not.toBe(before);
			});
			const shown = hovered() as string;
			fireEvent.click(wrapper(), { clientX, clientY: 100 });
			return shown;
		};
		const first = await click(150);
		expect(
			screen.getByRole("dialog", { name: `Usage on ${first}` }),
		).toBeTruthy();
		// Another day replaces it; the same day again closes it.
		const second = await click(400, first);
		expect(second).not.toBe(first);
		expect(
			screen.getByRole("dialog", { name: `Usage on ${second}` }),
		).toBeTruthy();
		await click(400);
		expect(screen.queryByRole("dialog")).toBeNull();
	});

	it("keeps saying to click a bar where there are bars", () => {
		renderSection(longWindow(MAX_BAR_DAYS));
		expect(
			screen.getByText(
				"Click a bar, or pick a day with Jump to day, to see that day's models.",
			),
		).toBeTruthy();
	});

	it("hovering an area names that model in the tooltip, and it goes when the cursor leaves", async () => {
		const { container } = draw(LONG);
		const tooltip = () =>
			container.querySelector(".recharts-tooltip-wrapper")?.textContent;
		const hover = async (area: number, model: string) => {
			fireEvent.mouseEnter(
				container.querySelectorAll(".recharts-area-area")[area] as Element,
			);
			fireEvent.mouseMove(
				container.querySelector(".recharts-wrapper") as Element,
				{ clientX: 150, clientY: 100 },
			);
			await waitFor(() => expect(tooltip()).toContain(model));
		};
		await hover(0, "alpha");
		expect(tooltip()).not.toContain("beta");
		await hover(1, "beta");
		expect(tooltip()).not.toContain("alpha");
		const before = tooltip();
		fireEvent.mouseLeave(
			container.querySelector(".recharts-wrapper") as Element,
		);
		// Moving over another day, with no stack under the cursor: it is that day, with nobody named.
		fireEvent.mouseMove(
			container.querySelector(".recharts-wrapper") as Element,
			{ clientX: 400, clientY: 100 },
		);
		await waitFor(() => expect(tooltip()).not.toBe(before));
		expect(tooltip()).not.toContain("beta");
	});
});

describe("DailyCostSection: its choices in the page URL", () => {
	const ALL_SOURCES = ["claude", "codex"];
	const src = (notionalCost: number, tokens: number): SourceTotals => ({
		notionalCost,
		tokens,
		responses: 1,
	});
	const URL_DAYS = [
		day(
			"2026-09-01",
			[totals("alpha", 2, 100), totals("beta", 1, 900)],
			undefined,
			{ claude: src(2, 100), codex: src(1, 900) },
		),
		day("2026-09-02", [totals("alpha", 3, 50)], undefined, {
			claude: src(3, 50),
		}),
		day("2026-09-03", []),
	];
	const at = (search: string) =>
		window.history.replaceState(null, "", `/${search}`);
	const draw = (days: DayBucket[] = URL_DAYS) =>
		renderSection(days, "Last days", ALL_SOURCES);
	const click = (name: string) =>
		fireEvent.click(screen.getByRole("button", { name }));
	const dialog = () => screen.queryByRole("dialog", { name: /Usage on/ });
	const entries = () => window.history.length;
	// A fresh entry at the end of the history for every test: replaceState would leave the previous
	// test's forward entries to be cut by a push, so a count of entries could never see one.
	beforeEach(() => {
		window.history.pushState(null, "", "/");
	});
	const hasPie = (container: HTMLElement) =>
		container.querySelector(".recharts-pie") !== null;

	it("opens on the stack, shape and measure the address names", () => {
		at("?stack=source&shape=pie&metric=tokens");
		const { container } = draw();
		expect(pressed("By source")).toBe("true");
		expect(pressed("By model")).toBe("false");
		expect(pressed("Pie")).toBe("true");
		expect(pressed("Tokens")).toBe("true");
		expect(hasPie(container)).toBe(true);
		expect(screen.getByRole("heading", { name: "Daily Tokens" })).toBeTruthy();
	});

	it("opens on the day the address names", () => {
		at("?day=2026-09-02");
		draw();
		expect(
			screen.getByRole("dialog", { name: "Usage on 2026-09-02" }),
		).toBeTruthy();
		expect(
			(screen.getByLabelText("Jump to day") as HTMLInputElement).value,
		).toBe("2026-09-02");
	});

	it("falls back to the defaults for values it does not know, and leaves the address alone", () => {
		at("?stack=nonesuch&shape=donut&metric=dollars&day=yesterday");
		const before = entries();
		draw();
		expect(pressed("By model")).toBe("true");
		expect(pressed("Bars")).toBe("true");
		expect(pressed("Cost")).toBe("true");
		expect(dialog()).toBeNull();
		expect(window.location.search).toBe(
			"?stack=nonesuch&shape=donut&metric=dollars&day=yesterday",
		);
		expect(entries()).toBe(before);
	});

	it("shape=pie under Total draws bars, as when Pie is chosen and then Total", () => {
		at("?stack=none&shape=pie");
		const { container } = draw();
		expect(pressed("Total")).toBe("true");
		expect(screen.queryByRole("button", { name: "Pie" })).toBeNull();
		expect(hasPie(container)).toBe(false);
		expect(barShapes(container).length).toBeGreaterThan(0);
	});

	it("each toggle writes its parameter to the address without adding a history entry", () => {
		draw();
		const before = entries();
		click("By source");
		expect(window.location.search).toBe("?stack=source");
		click("Pie");
		expect(window.location.search).toBe("?stack=source&shape=pie");
		click("Tokens");
		expect(window.location.search).toBe(
			"?stack=source&shape=pie&metric=tokens",
		);
		click("Total");
		expect(window.location.search).toBe("?stack=none&shape=pie&metric=tokens");
		expect(entries()).toBe(before);
	});

	it("choosing a default drops its parameter, so the bare address is bare again", () => {
		at("?stack=source&shape=pie&metric=tokens");
		draw();
		const before = entries();
		click("By model");
		expect(window.location.search).toBe("?shape=pie&metric=tokens");
		click("Bars");
		expect(window.location.search).toBe("?metric=tokens");
		click("Cost");
		expect(window.location.search).toBe("");
		expect(entries()).toBe(before);
	});

	it("never disturbs the window, source or range in the address", () => {
		at("?window=7d&source=claude&from=2026-09-01&to=2026-09-03&keep=1");
		const { container } = draw();
		click("By source");
		click("Tokens");
		fireEvent.click(barShapes(container)[0] as Element);
		click("Close");
		const params = new URLSearchParams(window.location.search);
		expect(Object.fromEntries(params)).toEqual({
			window: "7d",
			source: "claude",
			from: "2026-09-01",
			to: "2026-09-03",
			keep: "1",
			stack: "source",
			metric: "tokens",
		});
	});

	it("keeps the hash and the path when it writes", () => {
		window.history.replaceState(null, "", "/page?window=7d#daily-cost");
		draw();
		click("Tokens");
		expect(window.location.pathname).toBe("/page");
		expect(window.location.search).toBe("?window=7d&metric=tokens");
		expect(window.location.hash).toBe("#daily-cost");
	});

	it("clicking a bar sets the day and adds exactly one history entry", () => {
		const { container } = draw();
		const before = entries();
		fireEvent.click(barShapes(container)[0] as Element);
		expect(window.location.search).toBe("?day=2026-09-01");
		expect(entries()).toBe(before + 1);
		fireEvent.click(barShapes(container)[0] as Element);
		expect(window.location.search).toBe("");
		expect(dialog()).toBeNull();
	});

	it("Jump to day writes the same parameter", () => {
		draw();
		const before = entries();
		const input = screen.getByLabelText("Jump to day");
		fireEvent.change(input, { target: { value: "2026-09-03" } });
		expect(window.location.search).toBe("?day=2026-09-03");
		expect(entries()).toBe(before + 1);
		fireEvent.change(input, { target: { value: "" } });
		expect(window.location.search).toBe("");
		expect(dialog()).toBeNull();
	});

	it("typing a date year-digit by year-digit keeps what is typed and adds one history entry, at the end", () => {
		draw();
		const before = entries();
		const input = screen.getByLabelText("Jump to day") as HTMLInputElement;
		for (const typed of ["0002-09-01", "0020-09-01", "0202-09-01"]) {
			fireEvent.change(input, { target: { value: typed } });
			expect(input.value).toBe(typed);
			expect(window.location.search).toBe("");
			expect(dialog()).toBeNull();
			expect(entries()).toBe(before);
		}
		fireEvent.change(input, { target: { value: "2026-09-01" } });
		expect(input.value).toBe("2026-09-01");
		expect(window.location.search).toBe("?day=2026-09-01");
		expect(
			screen.getByRole("dialog", { name: "Usage on 2026-09-01" }),
		).toBeTruthy();
		expect(entries()).toBe(before + 1);
	});

	it("a typed date after the window's last day stays in the input as a draft and opens nothing", () => {
		draw();
		const before = entries();
		const input = screen.getByLabelText("Jump to day") as HTMLInputElement;
		fireEvent.change(input, { target: { value: "2026-12-01" } });
		expect(input.value).toBe("2026-12-01");
		expect(window.location.search).toBe("");
		expect(dialog()).toBeNull();
		expect(entries()).toBe(before);
	});

	it("clearing the input after an out-of-window draft empties it", () => {
		draw();
		const input = screen.getByLabelText("Jump to day") as HTMLInputElement;
		fireEvent.change(input, { target: { value: "0202-09-01" } });
		expect(input.value).toBe("0202-09-01");
		fireEvent.change(input, { target: { value: "" } });
		expect(input.value).toBe("");
		expect(window.location.search).toBe("");
		expect(dialog()).toBeNull();
	});

	it("typing the already-open day again after an out-of-window draft shows the open day, not the draft", () => {
		at("?day=2026-09-01");
		draw();
		const input = screen.getByLabelText("Jump to day") as HTMLInputElement;
		expect(input.value).toBe("2026-09-01");
		fireEvent.change(input, { target: { value: "0202-09-01" } });
		expect(input.value).toBe("0202-09-01");
		fireEvent.change(input, { target: { value: "2026-09-01" } });
		expect(input.value).toBe("2026-09-01");
		expect(window.location.search).toBe("?day=2026-09-01");
		expect(
			screen.getByRole("dialog", { name: "Usage on 2026-09-01" }),
		).toBeTruthy();
	});

	it("typing a date digit by digit leaves the window, source and range in the address alone", () => {
		at("?window=7d&source=claude&from=2026-09-01&to=2026-09-03&keep=1");
		draw();
		const input = screen.getByLabelText("Jump to day") as HTMLInputElement;
		const kept = {
			window: "7d",
			source: "claude",
			from: "2026-09-01",
			to: "2026-09-03",
			keep: "1",
		};
		const params = () =>
			Object.fromEntries(new URLSearchParams(window.location.search));
		for (const typed of ["0002-09-01", "0020-09-01", "0202-09-01"]) {
			fireEvent.change(input, { target: { value: typed } });
			expect(input.value).toBe(typed);
			expect(params()).toEqual(kept);
		}
		fireEvent.change(input, { target: { value: "2026-09-02" } });
		expect(input.value).toBe("2026-09-02");
		expect(params()).toEqual({ ...kept, day: "2026-09-02" });
	});

	it("a day clicked after an out-of-window draft replaces the draft in the input", () => {
		const { container } = draw();
		const input = screen.getByLabelText("Jump to day") as HTMLInputElement;
		fireEvent.change(input, { target: { value: "0202-09-01" } });
		fireEvent.click(barShapes(container)[1] as Element);
		expect(input.value).toBe("2026-09-02");
		expect(window.location.search).toBe("?day=2026-09-02");
	});

	it("clicking a day in the area chart writes the same parameter", async () => {
		const long = Array.from({ length: MAX_BAR_DAYS + 1 }, (_, i) => {
			const date = new Date(Date.UTC(2026, 0, 1 + i))
				.toISOString()
				.slice(0, 10);
			return day(date, [totals("alpha", 1, 100)]);
		});
		const { container } = draw(long);
		const wrapper = container.querySelector(".recharts-wrapper") as Element;
		fireEvent.mouseMove(wrapper, { clientX: 150, clientY: 100 });
		await waitFor(() =>
			expect(
				container.querySelector(".recharts-tooltip-wrapper")?.textContent,
			).toContain("2026-01-"),
		);
		const before = entries();
		fireEvent.click(wrapper, { clientX: 150, clientY: 100 });
		expect(window.location.search).toMatch(/^\?day=2026-01-\d\d$/);
		expect(entries()).toBe(before + 1);
		expect(dialog()).not.toBeNull();
	});

	it("Back closes the drawer, and Forward reopens it", async () => {
		const { container } = draw();
		fireEvent.click(barShapes(container)[0] as Element);
		expect(dialog()).not.toBeNull();
		await act(async () => {
			window.history.back();
		});
		await waitFor(() => expect(dialog()).toBeNull());
		expect(window.location.search).toBe("");
		await act(async () => {
			window.history.forward();
		});
		await waitFor(() =>
			expect(
				screen.getByRole("dialog", { name: "Usage on 2026-09-01" }),
			).toBeTruthy(),
		);
		expect(window.location.search).toBe("?day=2026-09-01");
	});

	it("Back from a second day returns to the first", async () => {
		draw();
		const input = screen.getByLabelText("Jump to day");
		fireEvent.change(input, { target: { value: "2026-09-01" } });
		fireEvent.change(input, { target: { value: "2026-09-02" } });
		await act(async () => {
			window.history.back();
		});
		await waitFor(() =>
			expect(
				screen.getByRole("dialog", { name: "Usage on 2026-09-01" }),
			).toBeTruthy(),
		);
	});

	it("a day outside the window opens nothing and is taken out of the address without a history entry", () => {
		at("?window=7d&day=2026-12-31&stack=source");
		const before = entries();
		draw();
		expect(dialog()).toBeNull();
		expect(window.location.search).toBe("?window=7d&stack=source");
		expect(entries()).toBe(before);
	});

	it("a window picked since takes out a day it no longer holds, and keeps one it still holds", () => {
		at("?day=2026-09-01");
		const { rerender } = draw();
		expect(dialog()).not.toBeNull();
		const before = entries();
		const next = URL_DAYS.slice(0, 2);
		const show = (days: DayBucket[]) =>
			rerender(
				<DailyCostSection
					days={days}
					previous={NO_PREVIOUS}
					sources={ALL_SOURCES}
					labelFor={modelLabeler(days)}
					windowLabel="Another window"
					loadDay={neverLoadDay}
				/>,
			);
		show(next);
		expect(dialog()).not.toBeNull();
		expect(window.location.search).toBe("?day=2026-09-01");
		show(URL_DAYS.slice(1));
		expect(dialog()).toBeNull();
		expect(window.location.search).toBe("");
		expect(entries()).toBe(before);
	});

	it("unmounted and mounted again at the same address, it shows the same toggles and the same open day", () => {
		const first = draw();
		click("By source");
		click("Tokens");
		click("Pie");
		fireEvent.change(screen.getByLabelText("Jump to day"), {
			target: { value: "2026-09-02" },
		});
		first.unmount();
		const second = draw();
		expect(pressed("By source")).toBe("true");
		expect(pressed("Tokens")).toBe("true");
		expect(pressed("Pie")).toBe("true");
		expect(
			screen.getByRole("dialog", { name: "Usage on 2026-09-02" }),
		).toBeTruthy();
		second.unmount();
	});

	it("follows the address when it changes by history alone, with no click", () => {
		draw();
		expect(pressed("Cost")).toBe("true");
		at("?metric=tokens&stack=none&shape=pie&day=2026-09-02");
		act(() => {
			window.dispatchEvent(new PopStateEvent("popstate"));
		});
		expect(pressed("Tokens")).toBe("true");
		expect(pressed("Total")).toBe("true");
		expect(
			screen.getByRole("dialog", { name: "Usage on 2026-09-02" }),
		).toBeTruthy();
		at("");
		act(() => {
			window.dispatchEvent(new PopStateEvent("popstate"));
		});
		expect(pressed("Cost")).toBe("true");
		expect(pressed("By model")).toBe("true");
		expect(dialog()).toBeNull();
	});
});

// The previous window's daily average, as a dashed line across the chart (myusage-gow.38): which
// days ran above the earlier pace.
describe("DailyCostSection: the previous period's daily average", () => {
	// The three days in DAYS are a window of three days; the 37.20 and 3.6M before it average
	// $12.40 and 1.2M a day.
	const PREVIOUS: PeriodTotals = {
		notionalCost: 37.2,
		tokens: 3_600_000,
		responses: 9,
	};
	const COST_LABEL = "prev avg $12.40/day";
	const TOKENS_LABEL = "prev avg 1.20M/day";
	const draw = (previous: PeriodTotals = PREVIOUS, days = DAYS) =>
		renderSection(days, "Last days", ["claude", "codex"], previous);
	const click = (name: string) =>
		fireEvent.click(screen.getByRole("button", { name }));
	const label = () => screen.queryByText(/^prev avg /)?.textContent ?? null;
	const lines = (container: HTMLElement) =>
		container.querySelectorAll(".recharts-reference-line-line");
	/** The y axis's drawn ticks, as numbers (cost mode: "$100.00" is 100). */
	const yTicks = (container: HTMLElement) =>
		[
			...container.querySelectorAll(
				".recharts-yAxis-tick-labels .recharts-cartesian-axis-tick-value",
			),
		].map((t) => Number((t.textContent ?? "").replace("$", "")));

	it("labels a dashed line with the previous average in cost, in each stack", () => {
		const { container } = draw();
		// Opens By model.
		expect(label()).toBe(COST_LABEL);
		expect(lines(container)).toHaveLength(1);
		expect(lines(container)[0]?.getAttribute("stroke-dasharray")).toBeTruthy();
		click("By source");
		expect(label()).toBe(COST_LABEL);
		expect(lines(container)).toHaveLength(1);
		click("Total");
		expect(label()).toBe(COST_LABEL);
		expect(lines(container)).toHaveLength(1);
	});

	it("labels it with the token average in Tokens, in each stack", () => {
		const { container } = draw();
		click("Tokens");
		expect(label()).toBe(TOKENS_LABEL);
		click("By source");
		expect(label()).toBe(TOKENS_LABEL);
		click("Total");
		expect(label()).toBe(TOKENS_LABEL);
		expect(lines(container)).toHaveLength(1);
	});

	it("is drawn in the area drawing of a window longer than MAX_BAR_DAYS, at that window's day count", () => {
		const long = Array.from({ length: MAX_BAR_DAYS + 1 }, (_, i) => {
			const date = new Date(Date.UTC(2026, 0, 1 + i));
			return day(date.toISOString().slice(0, 10), [totals("alpha", 1, 10)]);
		});
		const { container } = draw(
			{ notionalCost: 1210, tokens: 12_100, responses: 1 },
			long,
		);
		expect(container.querySelectorAll(".recharts-area").length).toBeGreaterThan(
			0,
		);
		expect(label()).toBe("prev avg $10.00/day");
		expect(lines(container)).toHaveLength(1);
		click("Tokens");
		expect(label()).toBe("prev avg 100/day");
	});

	it("is not drawn in the pie", () => {
		const { container } = draw();
		click("Pie");
		expect(container.querySelector(".recharts-pie")).not.toBeNull();
		expect(label()).toBeNull();
		expect(lines(container)).toHaveLength(0);
		click("By source");
		expect(label()).toBeNull();
	});

	it("is not drawn when the previous window had none of the measure", () => {
		const { container } = draw({ ...PREVIOUS, notionalCost: 0 });
		expect(label()).toBeNull();
		expect(lines(container)).toHaveLength(0);
		// Tokens it did have: the measure decides, not the whole window.
		click("Tokens");
		expect(label()).toBe(TOKENS_LABEL);
	});

	it("is each payload's own previous total over the window's day count, not a fixed text", () => {
		const first = draw({ ...PREVIOUS, notionalCost: 30 });
		expect(label()).toBe("prev avg $10.00/day");
		first.unmount();
		draw({ ...PREVIOUS, notionalCost: 6 });
		expect(label()).toBe("prev avg $2.00/day");
		click("Tokens");
		expect(label()).toBe(TOKENS_LABEL);
	});

	it("grows the y axis to include a previous average above every bar", () => {
		// The days' tallest is $3; the line is at $100 a day.
		const { container } = draw({ ...PREVIOUS, notionalCost: 300 });
		click("Total");
		const ticks = yTicks(container);
		expect(Math.max(...ticks)).toBeGreaterThanOrEqual(100);
		expect(label()).toBe("prev avg $100.00/day");
		// And with a line below the bars, the axis is the bars' own, not stretched.
		cleanup();
		const low = draw({ ...PREVIOUS, notionalCost: 0.3 });
		expect(Math.max(...yTicks(low.container))).toBeLessThan(100);
	});

	it("draws the line at the average's height on the y axis, not at the previous total or any other multiple", () => {
		// 7.20 over three days is $2.40 a day, between the $3 axis top and the ticks below it.
		const { container } = draw({ ...PREVIOUS, notionalCost: 7.2 });
		click("Total");
		const ticks = [
			...container.querySelectorAll(
				".recharts-yAxis-tick-labels .recharts-cartesian-axis-tick-value",
			),
		].map((t) => ({
			value: Number((t.textContent ?? "").replace("$", "")),
			y: Number(t.getAttribute("y")),
		}));
		const line = lines(container)[0];
		const lineY = Number(line?.getAttribute("y1"));
		expect(line?.getAttribute("y2")).toBe(line?.getAttribute("y1"));
		expect(ticks.length).toBeGreaterThan(2);
		// The axis starts at zero and the top tick is the largest value: a linear map from value to y.
		const top = ticks.reduce((a, b) => (b.value > a.value ? b : a));
		const bottom = ticks.reduce((a, b) => (b.value < a.value ? b : a));
		expect(bottom.value).toBe(0);
		expect(top.value).toBeGreaterThan(2.4);
		expect(top.value).toBeLessThan(7.2);
		const expectedY =
			bottom.y + ((top.y - bottom.y) * (2.4 - bottom.value)) / top.value;
		expect(lineY).toBeCloseTo(expectedY, 0);
		// Above the tick just below $2.40 and below the one just above it.
		const below = Math.max(
			...ticks.filter((t) => t.value <= 2.4).map((t) => t.value),
		);
		const above = Math.min(
			...ticks.filter((t) => t.value > 2.4).map((t) => t.value),
		);
		const yOf = (v: number) => ticks.find((t) => t.value === v)?.y as number;
		expect(lineY).toBeLessThanOrEqual(yOf(below));
		expect(lineY).toBeGreaterThanOrEqual(yOf(above));
	});

	it("names the previous average in the chart's accessible summary, and has no axe violation", async () => {
		const { container } = draw();
		const names = (line: string) => (name: string) =>
			name.includes(`The dashed line is at ${line}. The data table below`);
		expect(screen.getByRole("img", { name: names(COST_LABEL) })).toBeTruthy();
		click("Tokens");
		expect(screen.getByRole("img", { name: names(TOKENS_LABEL) })).toBeTruthy();
		await expectNoAxeViolations(container);
	});

	it("says nothing of a line in the summary when there is none", () => {
		draw(NO_PREVIOUS);
		expect(
			screen
				.getByRole("img", { name: /^Daily Cost by model/ })
				.getAttribute("aria-label"),
		).not.toMatch(/dashed line/);
	});
});

describe("DailyCostSection: large dollar amounts on the cost axis", () => {
	const BIG = [
		day("2026-09-01", [totals("alpha", 123_456.78, 100)], undefined, {
			claude: { notionalCost: 123_456.78, tokens: 100, responses: 1 },
		}),
		day("2026-09-02", [totals("alpha", 12_345.68, 50)], undefined, {
			claude: { notionalCost: 12_345.68, tokens: 50, responses: 1 },
		}),
	];
	const draw = () => renderSection(BIG, "Last 2 days", ["claude"]);
	const click = (name: string) =>
		fireEvent.click(screen.getByRole("button", { name }));
	/** The y axis's drawn width: the axis line sits on the plot area's left edge. */
	const axisWidth = (container: HTMLElement) =>
		Number(
			container
				.querySelector(".recharts-yAxis .recharts-cartesian-axis-line")
				?.getAttribute("width"),
		);
	const ticks = (container: HTMLElement) =>
		[
			...container.querySelectorAll(
				".recharts-yAxis-tick-labels .recharts-cartesian-axis-tick-value",
			),
		].map((t) => t.textContent ?? "");

	it.each([["By model"], ["By source"], ["Total"]])(
		"%s: the axis prints dollars with thousands separators",
		(stack) => {
			const { container } = draw();
			click(stack);
			const texts = ticks(container);
			expect(texts.length).toBeGreaterThan(2);
			for (const tick of texts) {
				expect(tick).toMatch(/^\$\d{1,3}(,\d{3})*\.\d{2}$/);
			}
			expect(texts.some((tick) => tick.includes(","))).toBe(true);
		},
	);

	it.each([["By model"], ["By source"], ["Total"]])(
		"%s: the axis is the shared money width, 84 px or more",
		(stack) => {
			const { container } = draw();
			click(stack);
			expect(axisWidth(container)).toBe(MONEY_AXIS_WIDTH);
			expect(axisWidth(container)).toBeGreaterThanOrEqual(84);
		},
	);

	it("writes the chart's text alternative with separators too", () => {
		draw();
		const name = screen
			.getByRole("img", { name: /^Daily Cost by model/ })
			.getAttribute("aria-label");
		expect(name).toContain("$123,456.78");
		expect(name).not.toMatch(/\$\d{4,}/);
	});
});

describe("DailyCostSection: stepping the day drawer to a neighbouring day", () => {
	// 2026-08-01 to 2026-08-07, a day of usage each but the 5th, which has none.
	const STEP_DAYS = [1, 2, 3, 4, 5, 6, 7].map((n) =>
		day(`2026-08-0${n}`, n === 5 ? [] : [totals("alpha", n, n * 100)]),
	);
	const asked = vi.fn((_day: string) => new Promise<DayResponses>(() => {}));
	const openAt = (open: string) => {
		window.history.pushState(null, "", `/?day=${open}`);
		return render(
			<DailyCostSection
				days={STEP_DAYS}
				previous={NO_PREVIOUS}
				sources={[]}
				labelFor={modelLabeler(STEP_DAYS)}
				windowLabel="Last 7 days"
				loadDay={asked}
			/>,
		);
	};
	const step = (name: "Previous day" | "Next day") =>
		screen.getByRole("button", { name });
	const dialog = (open: string) =>
		screen.getByRole("dialog", { name: `Usage on ${open}` });
	beforeEach(() => {
		asked.mockClear();
	});

	it("Next opens the next day: day in the address, one history entry, that day's totals, its responses asked for; Back returns", async () => {
		openAt("2026-08-03");
		const before = window.history.length;
		fireEvent.click(step("Next day"));
		expect(window.location.search).toBe("?day=2026-08-04");
		expect(window.history.length).toBe(before + 1);
		expect(
			within(dialog("2026-08-04")).getByRole("heading", { level: 3 })
				.textContent,
		).toContain("$4.00, 400 tokens, 1 responses");
		expect(asked).toHaveBeenLastCalledWith("2026-08-04");
		await act(async () => {
			window.history.back();
		});
		await waitFor(() => expect(dialog("2026-08-03")).toBeTruthy());
		expect(window.location.search).toBe("?day=2026-08-03");
	});

	it("Previous opens the day before, and the Jump to day input shows the day stepped to", () => {
		openAt("2026-08-03");
		fireEvent.click(step("Previous day"));
		expect(window.location.search).toBe("?day=2026-08-02");
		expect(dialog("2026-08-02")).toBeTruthy();
		expect(
			(screen.getByLabelText("Jump to day") as HTMLInputElement).value,
		).toBe("2026-08-02");
	});

	it("on the first day Previous is aria-disabled but still a tab stop, and pressing it changes nothing", () => {
		openAt("2026-08-01");
		const before = window.history.length;
		const previous = step("Previous day");
		expect(previous.getAttribute("aria-disabled")).toBe("true");
		expect((previous as HTMLButtonElement).disabled).toBe(false);
		expect(previous.tabIndex).toBe(0);
		previous.focus();
		fireEvent.click(previous);
		expect(window.location.search).toBe("?day=2026-08-01");
		expect(window.history.length).toBe(before);
		expect(document.activeElement).toBe(previous);
		expect(step("Next day").getAttribute("aria-disabled")).not.toBe("true");
	});

	it("on the last day Next is aria-disabled but still a tab stop, and pressing it changes nothing", () => {
		openAt("2026-08-07");
		const before = window.history.length;
		const next = step("Next day");
		expect(next.getAttribute("aria-disabled")).toBe("true");
		expect((next as HTMLButtonElement).disabled).toBe(false);
		expect(next.tabIndex).toBe(0);
		next.focus();
		fireEvent.click(next);
		expect(window.location.search).toBe("?day=2026-08-07");
		expect(window.history.length).toBe(before);
		expect(document.activeElement).toBe(next);
		expect(step("Previous day").getAttribute("aria-disabled")).not.toBe("true");
	});

	it("steps through a day of no usage rather than over it, and stops at the window's end though the calendar goes on", () => {
		openAt("2026-08-04");
		fireEvent.click(step("Next day"));
		expect(window.location.search).toBe("?day=2026-08-05");
		expect(
			within(dialog("2026-08-05")).getByText("No usage on this day."),
		).toBeTruthy();
		fireEvent.click(step("Next day"));
		expect(window.location.search).toBe("?day=2026-08-06");
		fireEvent.click(step("Next day"));
		expect(window.location.search).toBe("?day=2026-08-07");
		const before = window.history.length;
		fireEvent.click(step("Next day"));
		expect(window.location.search).toBe("?day=2026-08-07");
		expect(window.history.length).toBe(before);
	});

	it("Previous steps through a day of no usage too: from the 6th to the empty 5th, then on to the 4th", () => {
		openAt("2026-08-06");
		fireEvent.click(step("Previous day"));
		expect(window.location.search).toBe("?day=2026-08-05");
		expect(
			within(dialog("2026-08-05")).getByText("No usage on this day."),
		).toBeTruthy();
		fireEvent.click(step("Previous day"));
		expect(window.location.search).toBe("?day=2026-08-04");
		expect(dialog("2026-08-04")).toBeTruthy();
	});

	it("leaves focus on the pressed button after a step, and Enter and Space both step", () => {
		openAt("2026-08-02");
		const next = step("Next day");
		pressMatchKey(next, "Enter");
		expect(window.location.search).toBe("?day=2026-08-03");
		expect(document.activeElement).toBe(next);
		pressMatchKey(next, " ");
		expect(window.location.search).toBe("?day=2026-08-04");
		expect(document.activeElement).toBe(next);
		const previous = step("Previous day");
		pressMatchKey(previous, "Enter");
		expect(window.location.search).toBe("?day=2026-08-03");
		expect(document.activeElement).toBe(previous);
		expect(step("Next day")).toBe(next);
	});

	it("Escape after a step closes the drawer, drops the day from the address, and returns focus to the Jump to day input", () => {
		openAt("2026-08-03");
		fireEvent.click(step("Next day"));
		expect(window.location.search).toBe("?day=2026-08-04");
		fireEvent.keyDown(document, { key: "Escape" });
		expect(window.location.search).not.toContain("day=");
		expect(screen.queryByRole("dialog", { name: /Usage on/ })).toBeNull();
		expect(document.activeElement).toBe(screen.getByLabelText("Jump to day"));
	});

	it("Close after a step closes the drawer, drops the day from the address, and returns focus to the Jump to day input", () => {
		openAt("2026-08-03");
		fireEvent.click(step("Next day"));
		expect(window.location.search).toBe("?day=2026-08-04");
		fireEvent.click(screen.getByRole("button", { name: "Close" }));
		expect(window.location.search).not.toContain("day=");
		expect(screen.queryByRole("dialog", { name: /Usage on/ })).toBeNull();
		expect(document.activeElement).toBe(screen.getByLabelText("Jump to day"));
	});

	it("has no axe violation with the drawer open on the window's first day", async () => {
		openAt("2026-08-01");
		await expectNoAxeViolations(dialog("2026-08-01"));
	});
});
