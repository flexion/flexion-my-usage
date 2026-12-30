// @vitest-environment jsdom
import {
	cleanup,
	fireEvent,
	render,
	screen,
	waitFor,
	within,
} from "@testing-library/react";
import { type ComponentProps, useState } from "react";
import { afterEach, describe, expect, it, vi } from "vitest";
import type {
	DayBucket,
	DayToolCounts,
	TokenBuckets,
	TokenMix,
} from "../../usage-payload";
import { expectNoAxeViolations } from "../a11y.fixtures.js";
import { ErrorBoundary } from "../components/ErrorBoundary";
import { CHART_COLORS, STACK_COLORS } from "../lib/chartTheme";
import { EfficiencySection } from "./EfficiencySection";

/**
 * The section as the page holds it: the hide-outliers choice lives in the parent (App), so a test
 * that clicks the button needs a parent that keeps it. Starts with the outliers shown.
 */
function Held(
	props: Omit<
		ComponentProps<typeof EfficiencySection>,
		"outliersHidden" | "onToggleOutliers"
	>,
) {
	const [outliersHidden, setOutliersHidden] = useState(false);
	return (
		<EfficiencySection
			{...props}
			outliersHidden={outliersHidden}
			onToggleOutliers={() => setOutliersHidden((hidden) => !hidden)}
		/>
	);
}

afterEach(cleanup);

const mix = (over: Partial<TokenMix>): TokenMix => ({
	responses: 0,
	input: 0,
	output: 0,
	reasoning: 0,
	reasoningReportedOutput: 0,
	reasoningReportedResponses: 0,
	cacheRead: 0,
	cacheWrite: 0,
	toolReportingResponses: 0,
	toolUsingResponses: 0,
	toolCalls: [],
	...over,
});

/**
 * Renders the section for `tokenMix` over `days` and `toolDays`: by default one day holding all of
 * the mix, as a window of one day would have, so the chart's figures follow from the mix.
 */
const renderSection = (
	tokenMix: TokenMix,
	days: DayBucket[] = [
		day("2026-09-01", tokenMix.responses, {
			input: tokenMix.input,
			output: tokenMix.output,
			cacheRead: tokenMix.cacheRead,
			cacheWrite: tokenMix.cacheWrite,
		}),
	],
	toolDays: DayToolCounts[] = [
		tools(
			"2026-09-01",
			tokenMix.toolReportingResponses,
			tokenMix.toolUsingResponses,
		),
	],
) =>
	render(
		<Held
			mix={tokenMix}
			days={days}
			toolDays={toolDays}
			windowLabel="Last 30 days"
		/>,
	);

const tile = (name: string) => screen.getByRole("region", { name });

describe("EfficiencySection", () => {
	it("shows cache hit rate, average input and output per response, and reasoning share", () => {
		renderSection(
			mix({
				responses: 10,
				input: 1_000,
				cacheRead: 8_000,
				cacheWrite: 1_000,
				output: 3_000,
				reasoning: 1_000,
				reasoningReportedOutput: 3_000,
				reasoningReportedResponses: 10,
			}),
		);
		expect(within(tile("Cache hit rate")).getByText("80.0%")).toBeTruthy();
		// 10,000 input-side tokens over 10 responses.
		expect(
			within(tile("Avg input per response")).getByText("1.0k"),
		).toBeTruthy();
		// 4,000 output-side tokens (output plus reasoning) over 10 responses.
		expect(
			within(tile("Avg output per response")).getByText("400"),
		).toBeTruthy();
		expect(within(tile("Reasoning share")).getByText("25.0%")).toBeTruthy();
		expect(screen.getByRole("heading", { name: "Efficiency" })).toBeTruthy();
	});

	it("names the window on each figure", () => {
		renderSection(mix({ responses: 1, input: 5, output: 5 }));
		expect(
			within(tile("Cache hit rate")).getByText(/Last 30 days/),
		).toBeTruthy();
	});

	it("a window with no responses gets an honest empty state: no tiles, no zeros", () => {
		const { container } = render(
			<Held mix={mix({})} days={[]} toolDays={[]} windowLabel="Last 7 days" />,
		);
		expect(screen.getByRole("heading", { name: "Efficiency" })).toBeTruthy();
		expect(
			screen.getByText(
				"No responses in this window, so there is no efficiency to show.",
			),
		).toBeTruthy();
		expect(screen.queryByRole("region", { name: "Cache hit rate" })).toBeNull();
		expect(container.textContent).not.toMatch(/0\.0%|NaN/);
	});

	it("a figure that can't be measured reads as a dash, not 0%", () => {
		// Responses with no input-side tokens and no output-side tokens.
		renderSection(mix({ responses: 3 }));
		expect(within(tile("Cache hit rate")).getByText("-")).toBeTruthy();
		expect(within(tile("Reasoning share")).getByText("-")).toBeTruthy();
		expect(within(tile("Avg input per response")).getByText("0")).toBeTruthy();
	});

	it("a real 0% is shown as 0.0%: no cache reads against fresh input is a measurement", () => {
		renderSection(
			mix({
				responses: 2,
				input: 100,
				output: 50,
				reasoningReportedOutput: 50,
				reasoningReportedResponses: 2,
			}),
		);
		expect(within(tile("Cache hit rate")).getByText("0.0%")).toBeTruthy();
		expect(within(tile("Reasoning share")).getByText("0.0%")).toBeTruthy();
	});

	it("says reasoning is not reported, rather than 0.0%, when every response came from a source with no reasoning split", () => {
		// Claude Code counts thinking tokens inside output, so its reasoning is always 0.
		renderSection(
			mix({
				responses: 4,
				input: 100,
				output: 8_000,
				reasoning: 0,
				reasoningReportedOutput: 0,
				reasoningReportedResponses: 0,
			}),
		);
		const share = tile("Reasoning share");
		expect(within(share).getByText("-")).toBeTruthy();
		expect(share.textContent).toContain("not reported");
		expect(share.textContent).not.toContain("0.0%");
		// The tiles that don't depend on a reasoning split still show their figures.
		expect(
			within(tile("Avg output per response")).getByText("2.0k"),
		).toBeTruthy();
	});

	it("an opencode-style window of input-only responses shows no share but does not say reasoning is not reported", () => {
		renderSection(
			mix({ responses: 3, input: 900, reasoningReportedResponses: 3 }),
		);
		const share = tile("Reasoning share");
		expect(within(share).getByText("-")).toBeTruthy();
		expect(share.textContent).toContain("no output yet");
		expect(share.textContent).not.toContain("not reported");
	});

	it("when the only output came from a source with no reasoning split, says not reported rather than no output yet", () => {
		renderSection(
			mix({
				responses: 2,
				input: 17,
				output: 8_000,
				reasoningReportedOutput: 0,
				reasoningReportedResponses: 1,
			}),
		);
		const share = tile("Reasoning share");
		expect(within(share).getByText("-")).toBeTruthy();
		expect(share.textContent).toContain("not reported");
		expect(share.textContent).not.toContain("no output yet");
		expect(
			within(tile("Avg output per response")).getByText("4.0k"),
		).toBeTruthy();
	});

	it("a reporting source whose output-side tokens are all reasoning shows 100.0%", () => {
		renderSection(
			mix({ responses: 1, reasoning: 500, reasoningReportedResponses: 1 }),
		);
		const share = tile("Reasoning share");
		expect(within(share).getByText("100.0%")).toBeTruthy();
		expect(share.textContent).toContain("of output plus reasoning tokens");
	});

	it("in a mixed window, measures reasoning only over the output of sources that report it and says so", () => {
		renderSection(
			mix({
				responses: 3,
				output: 10_000,
				reasoning: 1_000,
				reasoningReportedOutput: 1_000,
				reasoningReportedResponses: 1,
			}),
		);
		const share = tile("Reasoning share");
		expect(within(share).getByText("50.0%")).toBeTruthy();
		expect(share.textContent).not.toContain("not reported");
		expect(share.textContent).toContain("for sources that report it");
	});
});

describe("EfficiencySection tool use", () => {
	const topTools = () => screen.queryByRole("region", { name: "Top tools" });

	it("shows the share of responses that called a tool, and the tools by calls", () => {
		renderSection(
			mix({
				responses: 10,
				toolReportingResponses: 10,
				toolUsingResponses: 4,
				toolCalls: [
					{ tool: "Read", calls: 12 },
					{ tool: "Bash", calls: 3 },
				],
			}),
		);
		const rate = tile("Tool-use rate");
		expect(within(rate).getByText("40.0%")).toBeTruthy();
		expect(rate.textContent).toContain("Last 30 days");
		expect(rate.textContent).toContain("of responses that called a tool");
		expect(rate.textContent).not.toContain("for sources that report it");
		const list = topTools();
		expect(
			within(list as HTMLElement)
				.getAllByRole("listitem")
				.map((item) => item.textContent),
		).toEqual(["Read12", "Bash3"]);
	});

	it("says it is not read, rather than 0.0%, when no source in the window has its tool calls read", () => {
		// opencode: its tool calls are in a table this reader never reads.
		renderSection(mix({ responses: 3, input: 100 }));
		const rate = tile("Tool-use rate");
		expect(within(rate).getByText("-")).toBeTruthy();
		expect(rate.textContent).toContain("not read from this window's sources");
		expect(rate.textContent).not.toContain("0.0%");
		expect(topTools()).toBeNull();
	});

	it("a real 0.0% is shown as one, with a line saying no tool was called", () => {
		renderSection(mix({ responses: 3, toolReportingResponses: 3 }));
		expect(within(tile("Tool-use rate")).getByText("0.0%")).toBeTruthy();
		expect(topTools()?.textContent).toContain("No tool calls in this window");
		expect(within(topTools() as HTMLElement).queryByRole("list")).toBeNull();
	});

	it("in a mixed window, measures only the sources that record tool calls and says so", () => {
		renderSection(
			mix({
				responses: 6,
				toolReportingResponses: 2,
				toolUsingResponses: 1,
				toolCalls: [{ tool: "Read", calls: 1 }],
			}),
		);
		const rate = tile("Tool-use rate");
		expect(within(rate).getByText("50.0%")).toBeTruthy();
		expect(rate.textContent).toContain("for sources that report it");
	});

	it("shows five tools at most", () => {
		renderSection(
			mix({
				responses: 7,
				toolReportingResponses: 7,
				toolUsingResponses: 7,
				toolCalls: ["a", "b", "c", "d", "e", "f", "g"].map((tool, i) => ({
					tool,
					calls: 10 - i,
				})),
			}),
		);
		expect(
			within(topTools() as HTMLElement)
				.getAllByRole("listitem")
				.map((item) => item.textContent),
		).toEqual(["a10", "b9", "c8", "d7", "e6"]);
	});

	it("shows no tool-use tile in a window with no responses", () => {
		render(
			<Held mix={mix({})} days={[]} toolDays={[]} windowLabel="Last 7 days" />,
		);
		expect(screen.queryByRole("region", { name: "Tool-use rate" })).toBeNull();
		expect(topTools()).toBeNull();
	});
});

describe("EfficiencySection token totals", () => {
	const totalsRegion = () =>
		screen.getByRole("region", { name: "Token totals" });
	/** One row of the totals as the reader sees it: its label, its figure and its share. */
	const rowOf = (label: string) => {
		const item = within(totalsRegion())
			.getAllByRole("listitem")
			.find((li) => li.firstElementChild?.textContent === label);
		const cells = Array.from(item?.children ?? []).map((c) => c.textContent);
		return { value: cells[1], share: cells[2] };
	};
	/** The list item for one row, found by its label. */
	const rowItem = (label: string) =>
		within(totalsRegion())
			.getAllByRole("listitem")
			.find((li) => li.firstElementChild?.textContent === label) as HTMLElement;
	const bucketSums = (m: TokenMix) => ({
		Input: m.input,
		"Cache read": m.cacheRead,
		"Cache write": m.cacheWrite,
		Output: m.output,
		Reasoning: m.reasoning,
	});
	const fixtureA = mix({
		responses: 10,
		input: 1_000,
		cacheRead: 8_000,
		cacheWrite: 500,
		output: 400,
		reasoning: 100,
		reasoningReportedResponses: 10,
	});
	const fixtureB = mix({
		responses: 3,
		input: 123_456,
		cacheRead: 7,
		cacheWrite: 1_234,
		output: 99_999,
		reasoning: 4_321,
		reasoningReportedResponses: 1,
	});

	it.each([
		[
			"first",
			fixtureA,
			{
				Input: "1,000",
				"Cache read": "8,000",
				"Cache write": "500",
				Output: "400",
				Reasoning: "100",
				Total: "10,000",
			},
		],
		[
			"second",
			fixtureB,
			{
				Input: "123,456",
				"Cache read": "7",
				"Cache write": "1,234",
				Output: "99,999",
				Reasoning: "4,321",
				Total: "229,017",
			},
		],
	])(
		"shows each bucket's sum for the %s fixture, and a total that is the five added up",
		(_name, fixture, expected) => {
			renderSection(fixture);
			for (const [label, figure] of Object.entries(expected)) {
				expect(within(rowItem(label)).getByText(figure)).toBeTruthy();
			}
		},
	);

	it("shows each bucket's share of the total", () => {
		renderSection(fixtureA);
		// The total is 10,000: input 10%, cache read 80%, cache write 5%, output 4%, reasoning 1%.
		expect(rowOf("Input").share).toBe("10.0%");
		expect(rowOf("Cache read").share).toBe("80.0%");
		expect(rowOf("Cache write").share).toBe("5.0%");
		expect(rowOf("Output").share).toBe("4.0%");
		expect(rowOf("Reasoning").share).toBe("1.0%");
	});

	it("shares add up to 100% within rounding", () => {
		renderSection(fixtureB);
		const shares = Object.keys(bucketSums(fixtureB)).map((label) =>
			Number.parseFloat(rowOf(label).share as string),
		);
		expect(shares.reduce((a, b) => a + b, 0)).toBeCloseTo(100, 5);
	});

	it("reads Reasoning as not reported, never 0, when no response reported it separately", () => {
		renderSection(
			mix({
				responses: 2,
				input: 10,
				cacheRead: 30,
				output: 60,
				reasoningReportedResponses: 0,
			}),
		);
		const reasoning = rowOf("Reasoning");
		expect(reasoning.value).toBe("not reported");
		expect(reasoning.share).toBe("");
		expect(rowOf("Output").value).toBe("60");
	});

	it("shows no totals, no readings and no note in an empty window", () => {
		render(
			<Held
				mix={mix({ responses: 0 })}
				days={[]}
				toolDays={[]}
				windowLabel="x"
			/>,
		);
		expect(screen.queryByRole("region", { name: "Token totals" })).toBeNull();
		expect(screen.queryByText(/Reading these numbers/)).toBeNull();
	});

	it("passes axe with totals, readings and the note on screen", async () => {
		const { container } = renderSection(
			mix({
				responses: 2,
				input: 90_000,
				cacheRead: 10_000,
				output: 500,
				reasoningReportedResponses: 2,
			}),
		);
		await expectNoAxeViolations(container);
	});
});

describe("EfficiencySection readings", () => {
	const cached = (cacheRead: number, input: number, responses = 10) =>
		mix({ responses, cacheRead, input, output: 10 });

	it("reads the cache hit rate in words under its tile, differently on each side of a threshold", () => {
		const { unmount } = renderSection(cached(90, 10));
		expect(tile("Cache hit rate").textContent).toContain(
			"most input came from the cache",
		);
		unmount();
		renderSection(cached(89, 11));
		const text = tile("Cache hit rate").textContent;
		expect(text).not.toContain("most input came from the cache");
		expect(text).toContain("some input was re-sent at full price");
	});

	it("gives no cache reading when the rate could not be measured", () => {
		renderSection(mix({ responses: 3 }));
		const text = tile("Cache hit rate").textContent;
		expect(text).not.toMatch(/most input|some input|low:/);
	});

	it("calls average input heavy above 20,000 tokens a response, not at exactly 20,000", () => {
		const { unmount } = renderSection(cached(0, 200_000));
		expect(tile("Avg input per response").textContent).not.toContain("heavy");
		unmount();
		renderSection(cached(0, 200_010));
		expect(tile("Avg input per response").textContent).toContain(
			"heavy: every response carries a large context",
		);
	});

	it("explains how to read heavy input with a low cache hit rate, whenever the window has tokens", () => {
		// Heavy input, nothing cached: the case the note is about.
		const { unmount } = renderSection(cached(0, 500_000));
		const note = screen.getByRole("region", { name: "Reading these numbers" });
		expect(note.textContent).toContain("full input price on every turn");
		unmount();
		// Light input, well cached: neither reading fires, and the note is still there.
		renderSection(cached(950, 50));
		expect(tile("Avg input per response").textContent).not.toContain("heavy");
		expect(tile("Cache hit rate").textContent).toContain(
			"most input came from the cache",
		);
		expect(
			screen.getByRole("region", { name: "Reading these numbers" }).textContent,
		).toContain("full input price on every turn");
	});
});

// Efficiency over time (myusage-gow.46): a daily chart of average input per response (bars), cache
// hit rate and tool-use rate (lines), drawn in the real recharts under jsdom like the other charts.

/** A day with `responses` responses and the given token buckets (the rest zero). */
function day(
	date: string,
	responses: number,
	buckets: Partial<TokenBuckets> = {},
): DayBucket {
	const tokenBuckets = {
		input: 0,
		output: 0,
		reasoning: 0,
		cacheRead: 0,
		cacheWrite: 0,
		...buckets,
	};
	return {
		day: date,
		byModel: {},
		bySource: {},
		notionalCost: 0,
		tokens: Object.values(tokenBuckets).reduce((a, b) => a + b, 0),
		responses,
		tokenBuckets,
	};
}

function tools(
	date: string,
	toolReportingResponses: number,
	toolUsingResponses: number,
): DayToolCounts {
	return { day: date, toolReportingResponses, toolUsingResponses };
}

/** The window's token mix as the data route sums it from these days. */
function mixOf(days: DayBucket[], toolDays: DayToolCounts[]): TokenMix {
	const sum = (pick: (d: DayBucket) => number) =>
		days.reduce((n, d) => n + pick(d), 0);
	return mix({
		responses: sum((d) => d.responses),
		input: sum((d) => d.tokenBuckets.input),
		output: sum((d) => d.tokenBuckets.output),
		cacheRead: sum((d) => d.tokenBuckets.cacheRead),
		cacheWrite: sum((d) => d.tokenBuckets.cacheWrite),
		toolReportingResponses: toolDays.reduce(
			(n, d) => n + d.toolReportingResponses,
			0,
		),
		toolUsingResponses: toolDays.reduce((n, d) => n + d.toolUsingResponses, 0),
	});
}

// Two days. The first: 10 responses from a source that records tool calls, 100,000 input-side
// tokens of which 90,000 are cache reads, and 4 of the 10 called a tool. The second: 2 responses
// and 80,000 input-side tokens, no cache reads, from a source that records no tool calls. The
// window's average input is 15.0k, neither day's figure.
const TWO_DAYS = [
	day("2026-09-01", 10, { input: 10_000, cacheRead: 90_000 }),
	day("2026-09-02", 2, { input: 80_000 }),
];
const TWO_DAYS_TOOLS = [tools("2026-09-01", 10, 4), tools("2026-09-02", 0, 0)];

// Four days: the two above, a quiet day, and a day of 5 responses whose tool-recording source
// answered without calling one (a real 0%).
const FOUR_DAYS = [
	...TWO_DAYS,
	day("2026-09-03", 0),
	day("2026-09-04", 5, { input: 5_000, cacheRead: 5_000 }),
];
const FOUR_DAYS_TOOLS = [
	...TWO_DAYS_TOOLS,
	tools("2026-09-03", 0, 0),
	tools("2026-09-04", 5, 0),
];

const TITLE = "Efficiency over time";

function renderChart(
	days: DayBucket[],
	toolDays: DayToolCounts[],
	tokenMix: TokenMix = mixOf(days, toolDays),
) {
	return renderSection(tokenMix, days, toolDays);
}

/** The chart's drawing, named by its one-sentence summary. */
const chartImage = () =>
	screen.getByRole("img", { name: new RegExp(`^${TITLE}`) });

const bars = (container: HTMLElement) => [
	...container.querySelectorAll(".recharts-bar-rectangle"),
];

const lines = (container: HTMLElement) => [
	...container.querySelectorAll(".recharts-line"),
];

/**
 * How many points each line draws, by the legend's name for it. Recharts keeps a line's dots in a
 * layer of their own, so a line's dots are found by the stroke its legend swatch shows: a line drawn
 * in another colour than its swatch has no points here.
 */
const pointCounts = (container: HTMLElement) =>
	Object.fromEntries(
		[...legend().querySelectorAll("li")]
			.filter((item) => item.querySelector("line") !== null)
			.map((item) => {
				const stroke = item.querySelector("line")?.getAttribute("stroke");
				const points = [
					...container.querySelectorAll(".recharts-line-dot"),
				].filter((dot) => dot.getAttribute("stroke") === stroke);
				return [item.textContent, points.length];
			}),
	);

/** What a drawn line looks like, and how many points it has (found by its stroke, as `pointCounts`). */
const drawnLines = (container: HTMLElement) =>
	lines(container).map((line) => {
		const curve = line.querySelector("path.recharts-line-curve") as Element;
		const stroke = curve.getAttribute("stroke");
		return {
			stroke,
			dash: curve.getAttribute("stroke-dasharray"),
			points: [...container.querySelectorAll(".recharts-line-dot")].filter(
				(dot) => dot.getAttribute("stroke") === stroke,
			).length,
		};
	});

/** The mark a legend entry shows for a series: its line, or its square for the bars. */
const swatch = (name: string) =>
	(within(legend()).getByText(name).closest("li") as HTMLElement).querySelector(
		"line, rect",
	) as Element;

/** The labels an axis draws (`yAxis` has the token axis and the rate axis), in the order drawn. */
const tickLabels = (container: HTMLElement, axis: "xAxis" | "yAxis") =>
	[
		...container.querySelectorAll(
			`.recharts-${axis}-tick-labels .recharts-cartesian-axis-tick-value`,
		),
	].map((t) => t.textContent ?? "");

const legend = () => screen.getByRole("list", { name: "Legend" });

const legendNames = () =>
	within(legend())
		.getAllByRole("listitem")
		.map((li) => li.textContent);

/**
 * Opens the data table disclosure the way a reader does and waits for the table, which is built
 * only while it is open; returns its rows as cell text, header first.
 */
async function openTable(): Promise<string[][]> {
	const summary = screen.getByText(`${TITLE} data table`);
	const details = summary.closest("details") as HTMLDetailsElement;
	if (!details.open) fireEvent.click(summary);
	await waitFor(() => expect(details.querySelector("table")).not.toBeNull());
	return [...details.querySelectorAll("tr")].map((row) =>
		[...row.querySelectorAll("th, td")].map((cell) => cell.textContent ?? ""),
	);
}

describe("EfficiencySection over time", () => {
	it("draws one bar for each day that has a response, and none for a day with none", () => {
		const { container } = renderChart(FOUR_DAYS, FOUR_DAYS_TOOLS);
		expect(screen.getByText(TITLE)).toBeTruthy();
		expect(bars(container)).toHaveLength(3);
	});

	it("draws a cache hit rate line with a point on each day that has input-side tokens, and a tool-use line with a point only on days that have a tool-reporting response", () => {
		const { container } = renderChart(FOUR_DAYS, FOUR_DAYS_TOOLS);
		const drawn = lines(container);
		expect(drawn).toHaveLength(2);
		// Cache hit rate: the 1st, 2nd and 4th. Tool use: the 1st and the 4th (a real 0%); the
		// 2nd's source records no tool calls and the 3rd had no responses, so neither has a point.
		expect(pointCounts(container)).toEqual({
			"Cache hit rate": 3,
			"Tool-use rate": 2,
		});
	});

	it("draws each line in the stroke and dash of its own legend swatch, and the bars in the fill of the square", () => {
		const { container } = renderChart(FOUR_DAYS, FOUR_DAYS_TOOLS);
		// The cache hit rate line has three points and the tool-use line two.
		const drawn = drawnLines(container);
		const cache = drawn.find((line) => line.points === 3);
		const tool = drawn.find((line) => line.points === 2);
		expect(drawn).toHaveLength(2);
		for (const [line, name] of [
			[cache, "Cache hit rate"],
			[tool, "Tool-use rate"],
		] as const) {
			const mark = swatch(name);
			expect(mark.tagName).toBe("line");
			expect(line?.stroke).toBeTruthy();
			expect(line?.dash).toBeTruthy();
			expect(line?.stroke).toBe(mark.getAttribute("stroke"));
			expect(line?.dash).toBe(mark.getAttribute("stroke-dasharray"));
		}
		const square = swatch("Avg input per response");
		expect(square.tagName).toBe("rect");
		const fills = new Set(
			[...container.querySelectorAll(".recharts-bar-rectangle path")].map((p) =>
				p.getAttribute("fill"),
			),
		);
		expect(fills).toEqual(new Set([square.getAttribute("fill")]));
	});

	it("draws the one line of a window with no tool counts in the stroke and dash of the cache hit rate swatch", () => {
		const { container } = renderChart(
			TWO_DAYS,
			TWO_DAYS.map((d) => tools(d.day, 0, 0)),
		);
		const [only] = drawnLines(container);
		const mark = swatch("Cache hit rate");
		expect(only?.stroke).toBe(mark.getAttribute("stroke"));
		expect(only?.dash).toBe(mark.getAttribute("stroke-dasharray"));
		expect(only?.dash).toBeTruthy();
	});

	it("gives the two lines a colour and a dash pattern each, apart from each other", () => {
		const { container } = renderChart(FOUR_DAYS, FOUR_DAYS_TOOLS);
		const [first, second] = lines(container).map((line) =>
			line.querySelector("path.recharts-line-curve"),
		);
		expect(first).toBeTruthy();
		expect(second).toBeTruthy();
		expect(first?.getAttribute("stroke")).not.toBe(
			second?.getAttribute("stroke"),
		);
		expect(first?.getAttribute("stroke-dasharray")).not.toBe(
			second?.getAttribute("stroke-dasharray"),
		);
	});

	it("draws the bars and each line in a colour src/web-theme.test.ts holds to 3:1 on the card, all three apart", () => {
		const { container } = renderChart(FOUR_DAYS, FOUR_DAYS_TOOLS);
		const allowed = new Set<string | null>([
			CHART_COLORS.accent,
			...STACK_COLORS,
		]);
		const barFills = new Set(
			[...container.querySelectorAll(".recharts-bar-rectangle path")].map((p) =>
				p.getAttribute("fill"),
			),
		);
		const strokes = lines(container).map(
			(line) =>
				line
					.querySelector("path.recharts-line-curve")
					?.getAttribute("stroke") ?? null,
		);
		expect(barFills.size).toBe(1);
		const colours = [...barFills, ...strokes];
		expect(colours).toHaveLength(3);
		for (const colour of colours) expect(allowed.has(colour)).toBe(true);
		expect(new Set(colours).size).toBe(3);
	});

	it("names all three series in a legend, bars first", () => {
		renderChart(FOUR_DAYS, FOUR_DAYS_TOOLS);
		expect(legendNames()).toEqual([
			"Avg input per response",
			"Cache hit rate",
			"Tool-use rate",
		]);
	});

	it("puts the rates on a 0 to 100% axis, whatever the rates are", () => {
		// The top rate (the tool-use rate) is 40%: only a fixed 0 to 100% domain reaches 100%.
		const { container } = renderChart(
			[
				day("2026-09-01", 10, { input: 7_000, cacheRead: 3_000 }),
				day("2026-09-02", 10, { input: 8_000, cacheRead: 2_000 }),
			],
			[tools("2026-09-01", 10, 4), tools("2026-09-02", 10, 2)],
		);
		const percents = tickLabels(container, "yAxis").filter((text) =>
			text.endsWith("%"),
		);
		expect(percents.length).toBeGreaterThan(1);
		const values = percents.map((text) => Number.parseFloat(text));
		expect(Math.min(...values)).toBe(0);
		expect(Math.max(...values)).toBe(100);
	});

	it("puts the average input on a token axis, read like the tiles", () => {
		const { container } = renderChart(TWO_DAYS, TWO_DAYS_TOOLS);
		const tokens = tickLabels(container, "yAxis").filter(
			(text) => !text.endsWith("%"),
		);
		// The tallest bar is the second day's 40.0k.
		expect(tokens).toContain("0");
		expect(tokens).toContain("40.0k");
		expect(tokens.every((text) => /^\d+(\.\d)?k?$/.test(text))).toBe(true);
	});

	it("labels the days with the calendar-aware date axis", () => {
		const names = Array.from({ length: 40 }, (_, i) =>
			i < 31
				? `2026-08-${String(i + 1).padStart(2, "0")}`
				: `2026-09-${String(i - 30).padStart(2, "0")}`,
		);
		const days = names.map((name) => day(name, 2, { input: 100 }));
		const { container } = renderChart(
			days,
			names.map((name) => tools(name, 2, 1)),
		);
		// 40 days: every fourth day by its day of the month, and the months named where they begin.
		expect(tickLabels(container, "xAxis")).toEqual([
			"Aug",
			"5",
			"9",
			"13",
			"17",
			"21",
			"25",
			"29",
			"Sep",
			"6",
		]);
	});

	it("is a drawing with a one-sentence summary as its name, pointing to the data table", () => {
		renderChart(TWO_DAYS, TWO_DAYS_TOOLS);
		expect(chartImage().getAttribute("aria-label")).toBe(
			"Efficiency over time, 2 days from 2026-09-01 to 2026-09-02. Bars show the average input per response; lines show the cache hit rate and the tool-use rate, on a 0 to 100% axis. The data table below has every figure.",
		);
	});

	it("says '1 day' and its date for a one-day chart, and names no tool-use rate when none is drawn", () => {
		renderChart(
			[day("2026-09-01", 3, { input: 100 })],
			[tools("2026-09-01", 0, 0)],
		);
		expect(chartImage().getAttribute("aria-label")).toBe(
			"Efficiency over time, 1 day, 2026-09-01. Bars show the average input per response; a line shows the cache hit rate, on a 0 to 100% axis. The data table below has every figure.",
		);
	});

	it("is not a keyboard stop of its own: nothing inside the drawing takes focus", () => {
		renderChart(FOUR_DAYS, FOUR_DAYS_TOOLS);
		const stops = [
			...chartImage().querySelectorAll(
				"a[href], button, input, select, textarea, [tabindex], [contenteditable]",
			),
		].filter((el) => Number(el.getAttribute("tabindex") ?? 0) >= 0);
		expect(stops).toEqual([]);
		expect(chartImage().getAttribute("tabindex")).toBeNull();
	});

	it("lists every day in the data table with its three figures, and a dash where there is none", async () => {
		renderChart(FOUR_DAYS, FOUR_DAYS_TOOLS);
		expect(await openTable()).toEqual([
			["Day", "Avg input per response", "Cache hit rate", "Tool-use rate"],
			["2026-09-01", "10.0k", "90.0%", "40.0%"],
			["2026-09-02", "40.0k", "0.0%", "-"],
			["2026-09-03", "-", "-", "-"],
			["2026-09-04", "2.0k", "50.0%", "0.0%"],
		]);
	});

	it("would fail if faked: each day reads its own figures, not the window's 15.0k average", async () => {
		renderChart(TWO_DAYS, TWO_DAYS_TOOLS);
		// The window's tile is the figure no day has.
		expect(
			within(tile("Avg input per response")).getByText("15.0k"),
		).toBeTruthy();
		const rows = await openTable();
		expect(rows[1]).toEqual(["2026-09-01", "10.0k", "90.0%", "40.0%"]);
		expect(rows[2]).toEqual(["2026-09-02", "40.0k", "0.0%", "-"]);
		expect(rows.flat()).not.toContain("15.0k");
	});

	it("has a day with responses but no input-side tokens read 0 for input and a dash for the cache hit rate", async () => {
		renderChart(
			[day("2026-09-01", 3, { output: 500 })],
			[tools("2026-09-01", 3, 3)],
		);
		expect((await openTable())[1]).toEqual(["2026-09-01", "0", "-", "100.0%"]);
	});

	it("draws no cache hit rate point for a day with responses but no input-side tokens, while the tool line keeps its point", () => {
		const { container } = renderChart(
			[
				day("2026-09-01", 2, { input: 100, cacheRead: 100 }),
				day("2026-09-02", 3, { output: 500 }),
			],
			[tools("2026-09-01", 2, 1), tools("2026-09-02", 3, 1)],
		);
		// One cache hit rate point (the 1st), two tool-use points (both days).
		expect(pointCounts(container)).toEqual({
			"Cache hit rate": 1,
			"Tool-use rate": 2,
		});
	});

	it("names the tool-use rate in its summary only when the chart draws one", () => {
		renderChart(TWO_DAYS, TWO_DAYS_TOOLS);
		expect(chartImage().getAttribute("aria-label")).toMatch(/tool-use rate/i);
		cleanup();
		renderChart(
			TWO_DAYS,
			TWO_DAYS.map((d) => tools(d.day, 0, 0)),
		);
		const summary = chartImage().getAttribute("aria-label") ?? "";
		expect(summary).toMatch(/average input per response/i);
		expect(summary).toMatch(/cache hit rate/i);
		expect(summary).not.toMatch(/tool/i);
		expect(summary).toMatch(/data table/);
	});

	it("shows a day's three figures in the tooltip on hover, and the other day's on the other", async () => {
		const { container } = renderChart(TWO_DAYS, TWO_DAYS_TOOLS);
		const wrapper = container.querySelector(".recharts-wrapper") as Element;
		const tooltip = () =>
			container.querySelector(".recharts-tooltip-wrapper")?.textContent ?? "";
		fireEvent.mouseMove(wrapper, { clientX: 150, clientY: 100 });
		await waitFor(() => expect(tooltip()).toContain("40.0%"));
		expect(tooltip()).toContain("10.0k");
		expect(tooltip()).toContain("90.0%");
		fireEvent.mouseMove(wrapper, { clientX: 640, clientY: 100 });
		await waitFor(() => expect(tooltip()).toContain("40.0k"));
		expect(tooltip()).toContain("0.0%");
		expect(tooltip()).not.toContain("10.0k");
	});

	it("shows a dash for the tool-use rate in the tooltip of a day that has none", async () => {
		const { container } = renderChart(TWO_DAYS, TWO_DAYS_TOOLS);
		const wrapper = container.querySelector(".recharts-wrapper") as Element;
		const tooltip = () =>
			container.querySelector(".recharts-tooltip-wrapper") as HTMLElement;
		/** One of the tooltip's figures by its name. */
		const figure = (name: string) =>
			[...tooltip().querySelectorAll("[data-figure]")].find(
				(row) => row.firstElementChild?.textContent === name,
			)?.lastElementChild?.textContent;
		fireEvent.mouseMove(wrapper, { clientX: 640, clientY: 100 });
		await waitFor(() => expect(figure("Avg input per response")).toBe("40.0k"));
		expect(figure("Cache hit rate")).toBe("0.0%");
		expect(figure("Tool-use rate")).toBe("-");
	});

	it("keeps the card drawn when a refresh shifts the days under a pointer resting on the chart", async () => {
		const sectionFor = (days: DayBucket[], toolDays: DayToolCounts[]) => (
			<ErrorBoundary title="Efficiency" resetKey={days}>
				<Held
					mix={mixOf(days, toolDays)}
					days={days}
					toolDays={toolDays}
					windowLabel="Last 30 days"
				/>
			</ErrorBoundary>
		);
		const { container, rerender } = render(
			sectionFor(TWO_DAYS, TWO_DAYS_TOOLS),
		);
		const wrapper = container.querySelector(".recharts-wrapper") as Element;
		const tooltip = () =>
			container.querySelector(".recharts-tooltip-wrapper")?.textContent ?? "";
		fireEvent.mouseMove(wrapper, { clientX: 150, clientY: 100 });
		await waitFor(() => expect(tooltip()).toContain("2026-09-01"));
		// The window rolls a day: the first day is gone, a new one is last.
		const shifted = [
			TWO_DAYS[1] as DayBucket,
			day("2026-09-03", 4, { input: 20_000, cacheRead: 20_000 }),
		];
		rerender(
			sectionFor(shifted, [
				tools("2026-09-02", 0, 0),
				tools("2026-09-03", 4, 2),
			]),
		);
		expect(screen.queryByRole("alert")).toBeNull();
		expect(
			screen.getByRole("img", { name: new RegExp(`^${TITLE}`) }),
		).toBeTruthy();
		expect(screen.getByText(TITLE)).toBeTruthy();
	});

	it("shows only the other two figures in the tooltip when no source records tool calls", async () => {
		const toolDays = TWO_DAYS.map((d) => tools(d.day, 0, 0));
		const { container } = renderChart(TWO_DAYS, toolDays);
		const wrapper = container.querySelector(".recharts-wrapper") as Element;
		const tooltip = () =>
			container.querySelector(".recharts-tooltip-wrapper")?.textContent ?? "";
		fireEvent.mouseMove(wrapper, { clientX: 150, clientY: 100 });
		await waitFor(() => expect(tooltip()).toContain("90.0%"));
		expect(tooltip()).toContain("10.0k");
		expect(tooltip()).not.toMatch(/tool/i);
	});

	it("draws no tool line, no tool legend entry and no tool column when no source records tool calls, and the tile still reads not read", async () => {
		const toolDays = TWO_DAYS.map((d) => tools(d.day, 0, 0));
		const { container } = renderChart(TWO_DAYS, toolDays);
		expect(lines(container)).toHaveLength(1);
		expect(pointCounts(container)).toEqual({ "Cache hit rate": 2 });
		expect(legendNames()).toEqual(["Avg input per response", "Cache hit rate"]);
		expect(await openTable()).toEqual([
			["Day", "Avg input per response", "Cache hit rate"],
			["2026-09-01", "10.0k", "90.0%"],
			["2026-09-02", "40.0k", "0.0%"],
		]);
		expect(tile("Tool-use rate").textContent).toContain("not read");
	});

	it("shows the existing empty state and no chart when the window has no responses", () => {
		const days = [day("2026-09-01", 0), day("2026-09-02", 0)];
		const toolDays = days.map((d) => tools(d.day, 0, 0));
		const { container } = renderChart(days, toolDays, mix({}));
		expect(
			screen.getByText(
				"No responses in this window, so there is no efficiency to show.",
			),
		).toBeTruthy();
		expect(screen.queryByText(TITLE)).toBeNull();
		expect(screen.queryByRole("img", { name: new RegExp(TITLE) })).toBeNull();
		expect(screen.queryByText(`${TITLE} data table`)).toBeNull();
		expect(container.querySelector(".recharts-wrapper")).toBeNull();
	});

	it("draws a year of days: the legend, the summary and a table row for every day", async () => {
		const names = Array.from({ length: 365 }, (_, i) => {
			const date = new Date(Date.UTC(2025, 9, 1 + i));
			return date.toISOString().slice(0, 10);
		});
		const days = names.map((name, i) =>
			day(
				name,
				i % 7 === 0 ? 0 : 3,
				i % 7 === 0 ? {} : { input: 900, cacheRead: 2_100 },
			),
		);
		const toolDays = names.map((name, i) =>
			tools(name, i % 7 === 0 ? 0 : 3, i % 7 === 0 ? 0 : 1),
		);
		renderChart(days, toolDays);
		expect(legendNames()).toHaveLength(3);
		const summary = chartImage().getAttribute("aria-label") ?? "";
		expect(summary).toContain("2025-10-01");
		expect(summary).toContain("2026-09-30");
		const rows = await openTable();
		expect(rows).toHaveLength(366);
		expect(rows[1]).toEqual(["2025-10-01", "-", "-", "-"]);
		expect(rows[2]).toEqual(["2025-10-02", "1.0k", "70.0%", "33.3%"]);
	});

	it("passes axe with the chart on the page and its data table open", async () => {
		const { container } = renderChart(FOUR_DAYS, FOUR_DAYS_TOOLS);
		await openTable();
		await expectNoAxeViolations(container);
	});
});

// Hide outlier days (myusage-gow.47): a day whose average input is more than 3 times the median of
// the days that have a response stretches the token axis; a button leaves its bar out.

/** One response a day, `input` fresh and `cacheRead` cached input-side tokens, one tool call each. */
const busyDay = (date: string, input: number, cacheRead = 0) => ({
	day: day(date, 1, { input, cacheRead }),
	tools: tools(date, 1, 1),
});

function windowOf(...parts: ReturnType<typeof busyDay>[]) {
	return { days: parts.map((p) => p.day), toolDays: parts.map((p) => p.tools) };
}

// Averages of 10k, 10k, 12k, 14k and 200k. The 200k day (cache hit rate 75%) is 16 times the
// median, 12k.
const WITH_OUTLIER = windowOf(
	busyDay("2026-12-01", 10_000),
	busyDay("2026-12-02", 10_000),
	busyDay("2026-12-03", 12_000),
	busyDay("2026-12-04", 14_000),
	busyDay("2026-12-05", 50_000, 150_000),
);

// Averages of 10k, 10k, 12k, 14k and 30k: the largest day is only 2.5 times the median.
const WITHOUT_OUTLIER = windowOf(
	busyDay("2026-12-01", 10_000),
	busyDay("2026-12-02", 10_000),
	busyDay("2026-12-03", 12_000),
	busyDay("2026-12-04", 14_000),
	busyDay("2026-12-05", 30_000),
);

// Averages of 1k, 1k, 1k, 1k, 1k, 90k and 412k: two days far above the median.
const WITH_TWO_OUTLIERS = windowOf(
	busyDay("2026-12-01", 1_000),
	busyDay("2026-12-02", 1_000),
	busyDay("2026-12-03", 412_000),
	busyDay("2026-12-04", 1_000),
	busyDay("2026-12-05", 1_000),
	busyDay("2026-12-06", 1_000),
	busyDay("2026-12-07", 90_000),
);

const renderWindow = (w: ReturnType<typeof windowOf>) =>
	renderChart(w.days, w.toolDays);

const outlierButton = () =>
	screen.getByRole("button", { name: /^(Hide|Show) \d+ outlier days?$/ });
const hiddenLine = () => screen.queryByText(/^Hidden: /)?.textContent ?? null;

/** The token axis's labels as numbers: the rate axis's "%" labels left out. */
const tokenTicks = (container: HTMLElement) =>
	tickLabels(container, "yAxis")
		.filter((label) => !label.endsWith("%"))
		.map((label) =>
			label.endsWith("k") ? Number.parseFloat(label) * 1000 : Number(label),
		);

describe("EfficiencySection outlier days", () => {
	it("shows no button when no day is more than 3 times the median, though one is the largest", () => {
		renderWindow(WITHOUT_OUTLIER);
		expect(screen.queryByRole("button", { name: /outlier/ })).toBeNull();
		expect(hiddenLine()).toBeNull();
	});

	it("shows no button for a window of one day, or of days that are all equal", () => {
		renderWindow(windowOf(busyDay("2026-12-01", 500_000)));
		expect(screen.queryByRole("button", { name: /outlier/ })).toBeNull();
		cleanup();
		renderWindow(
			windowOf(
				busyDay("2026-12-01", 7_000),
				busyDay("2026-12-02", 7_000),
				busyDay("2026-12-03", 7_000),
			),
		);
		expect(screen.queryByRole("button", { name: /outlier/ })).toBeNull();
	});

	it("offers 'Hide 1 outlier day' for one outlier, unpressed, with every bar drawn and nothing named hidden", () => {
		const { container } = renderWindow(WITH_OUTLIER);
		const button = screen.getByRole("button", { name: "Hide 1 outlier day" });
		expect(button.getAttribute("aria-pressed")).toBe("false");
		expect(bars(container)).toHaveLength(5);
		expect(hiddenLine()).toBeNull();
		expect(Math.max(...tokenTicks(container))).toBeGreaterThanOrEqual(200_000);
	});

	it("offers 'Hide 2 outlier days' for two", () => {
		renderWindow(WITH_TWO_OUTLIERS);
		expect(
			screen.getByRole("button", { name: "Hide 2 outlier days" }),
		).toBeTruthy();
	});

	it("is a native button placed above the chart, named by exactly its visible text", () => {
		renderWindow(WITH_OUTLIER);
		const button = screen.getByRole("button", { name: "Hide 1 outlier day" });
		expect(button.tagName).toBe("BUTTON");
		expect(button.getAttribute("type")).toBe("button");
		expect(button.textContent).toBe("Hide 1 outlier day");
		expect(
			button.compareDocumentPosition(chartImage()) &
				Node.DOCUMENT_POSITION_FOLLOWING,
		).toBeTruthy();
	});

	it("pressed, leaves out exactly the outlier's bar, rescales the token axis and reads 'Show 1 outlier day'", () => {
		const { container } = renderWindow(WITH_OUTLIER);
		fireEvent.click(screen.getByRole("button", { name: "Hide 1 outlier day" }));
		const button = screen.getByRole("button", { name: "Show 1 outlier day" });
		expect(button.getAttribute("aria-pressed")).toBe("true");
		expect(bars(container)).toHaveLength(4);
		const largest = Math.max(...tokenTicks(container));
		expect(largest).toBeLessThan(200_000);
		expect(largest).toBeGreaterThanOrEqual(14_000);
	});

	it("names the hidden day and its figure in a line under the chart", () => {
		renderWindow(WITH_OUTLIER);
		fireEvent.click(outlierButton());
		expect(hiddenLine()).toBe("Hidden: 2026-12-05 (200.0k)");
		const line = screen.getByText(/^Hidden: /);
		expect(
			chartImage().compareDocumentPosition(line) &
				Node.DOCUMENT_POSITION_FOLLOWING,
		).toBeTruthy();
	});

	it("names every hidden day, in day order, and removes exactly their bars", () => {
		const { container } = renderWindow(WITH_TWO_OUTLIERS);
		fireEvent.click(outlierButton());
		expect(hiddenLine()).toBe(
			"Hidden: 2026-12-03 (412.0k), 2026-12-07 (90.0k)",
		);
		expect(bars(container)).toHaveLength(5);
		expect(outlierButton().textContent).toBe("Show 2 outlier days");
	});

	it("keeps the cache hit rate and tool-use points on the hidden day: only the bar goes", () => {
		const { container } = renderWindow(WITH_OUTLIER);
		fireEvent.click(outlierButton());
		expect(pointCounts(container)).toEqual({
			"Cache hit rate": 5,
			"Tool-use rate": 5,
		});
	});

	it("lists every day in the data table, keeps the hidden day's figures and marks it hidden", async () => {
		renderWindow(WITH_OUTLIER);
		fireEvent.click(outlierButton());
		expect(await openTable()).toEqual([
			["Day", "Avg input per response", "Cache hit rate", "Tool-use rate"],
			["2026-12-01", "10.0k", "0.0%", "100.0%"],
			["2026-12-02", "10.0k", "0.0%", "100.0%"],
			["2026-12-03", "12.0k", "0.0%", "100.0%"],
			["2026-12-04", "14.0k", "0.0%", "100.0%"],
			["2026-12-05 (bar hidden)", "200.0k", "75.0%", "100.0%"],
		]);
	});

	it("does not mark any table row while nothing is hidden", async () => {
		renderWindow(WITH_OUTLIER);
		const rows = await openTable();
		expect(rows.flat().some((cell) => cell.includes("hidden"))).toBe(false);
		expect(rows[5]).toEqual(["2026-12-05", "200.0k", "75.0%", "100.0%"]);
	});

	it("says in the chart's accessible summary how many days are hidden, and nothing about it before", () => {
		renderWindow(WITH_TWO_OUTLIERS);
		expect(chartImage().getAttribute("aria-label")).not.toMatch(/hidden/);
		fireEvent.click(outlierButton());
		expect(chartImage().getAttribute("aria-label")).toContain(
			"2 outlier days are hidden from the bars",
		);
		cleanup();
		renderWindow(WITH_OUTLIER);
		fireEvent.click(outlierButton());
		expect(chartImage().getAttribute("aria-label")).toContain(
			"1 outlier day is hidden from the bars",
		);
	});

	it("pressed again, restores the bars, the axis and the line, and reads 'Hide 1 outlier day' again", () => {
		const { container } = renderWindow(WITH_OUTLIER);
		fireEvent.click(outlierButton());
		fireEvent.click(outlierButton());
		const button = screen.getByRole("button", { name: "Hide 1 outlier day" });
		expect(button.getAttribute("aria-pressed")).toBe("false");
		expect(bars(container)).toHaveLength(5);
		expect(Math.max(...tokenTicks(container))).toBeGreaterThanOrEqual(200_000);
		expect(hiddenLine()).toBeNull();
		expect(chartImage().getAttribute("aria-label")).not.toMatch(/hidden/);
	});

	it("is a native button, so Enter and Space press it as a browser does: their default is left alone", () => {
		const { container } = renderWindow(WITH_OUTLIER);
		const button = outlierButton();
		expect(button.tagName).toBe("BUTTON");
		// fireEvent returns false when a handler cancelled the event's default, which would stop the
		// browser turning the key into a click.
		expect(fireEvent.keyDown(button, { key: "Enter" })).toBe(true);
		expect(fireEvent.keyUp(button, { key: " " })).toBe(true);
		// The click the browser makes from either key presses it.
		fireEvent.click(button);
		expect(outlierButton().getAttribute("aria-pressed")).toBe("true");
		expect(bars(container)).toHaveLength(4);
	});

	it("is controlled by the page: it draws what it is told and asks for a toggle without flipping itself", () => {
		const onToggle = vi.fn();
		const { container } = render(
			<EfficiencySection
				mix={mixOf(WITH_OUTLIER.days, WITH_OUTLIER.toolDays)}
				days={WITH_OUTLIER.days}
				toolDays={WITH_OUTLIER.toolDays}
				windowLabel="Last 7 days"
				outliersHidden={true}
				onToggleOutliers={onToggle}
			/>,
		);
		expect(outlierButton().textContent).toBe("Show 1 outlier day");
		expect(bars(container)).toHaveLength(4);
		fireEvent.click(outlierButton());
		expect(onToggle).toHaveBeenCalledTimes(1);
		expect(outlierButton().textContent).toBe("Show 1 outlier day");
		expect(bars(container)).toHaveLength(4);
	});

	it("keeps the choice through new days, a window with no outlier and one with no responses, while the page holds it", () => {
		const { rerender } = renderWindow(WITH_OUTLIER);
		fireEvent.click(outlierButton());
		const show = (
			w: ReturnType<typeof windowOf>,
			tokenMix = mixOf(w.days, w.toolDays),
		) =>
			rerender(
				<Held
					mix={tokenMix}
					days={w.days}
					toolDays={w.toolDays}
					windowLabel="Last 7 days"
				/>,
			);
		show(WITH_TWO_OUTLIERS);
		expect(outlierButton().textContent).toBe("Show 2 outlier days");
		expect(hiddenLine()).toBe(
			"Hidden: 2026-12-03 (412.0k), 2026-12-07 (90.0k)",
		);
		show(WITHOUT_OUTLIER);
		expect(screen.queryByRole("button", { name: /outlier/ })).toBeNull();
		// A window with no responses at all: the empty state, with no chart and no button.
		show(windowOf(), mix({}));
		expect(screen.getByText(/No responses in this window/)).toBeTruthy();
		expect(screen.queryByRole("button", { name: /outlier/ })).toBeNull();
		show(WITH_OUTLIER);
		expect(outlierButton().textContent).toBe("Show 1 outlier day");
		expect(outlierButton().getAttribute("aria-pressed")).toBe("true");
		expect(hiddenLine()).toBe("Hidden: 2026-12-05 (200.0k)");
	});

	it("still shows a hidden day's figures in its tooltip on hover: only the bar is gone", async () => {
		const { container } = renderWindow(WITH_OUTLIER);
		fireEvent.click(outlierButton());
		const wrapper = container.querySelector(".recharts-wrapper") as Element;
		const tooltip = () =>
			container.querySelector(".recharts-tooltip-wrapper")?.textContent ?? "";
		fireEvent.mouseMove(wrapper, { clientX: 640, clientY: 100 });
		await waitFor(() => expect(tooltip()).toContain("2026-12-05"));
		expect(tooltip()).toContain("200.0k");
		expect(tooltip()).toContain("75.0%");
	});

	it("passes axe with the outliers hidden and the data table open", async () => {
		const { container } = renderWindow(WITH_OUTLIER);
		fireEvent.click(outlierButton());
		await openTable();
		await expectNoAxeViolations(container);
	});

	it("passes axe with the button unpressed", async () => {
		const { container } = renderWindow(WITH_OUTLIER);
		await expectNoAxeViolations(container);
	});
});
