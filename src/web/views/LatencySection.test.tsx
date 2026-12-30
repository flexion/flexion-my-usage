// @vitest-environment jsdom
import {
	cleanup,
	fireEvent,
	render,
	screen,
	waitFor,
	within,
} from "@testing-library/react";
import { afterEach, describe, expect, it } from "vitest";
import type {
	LatencySource,
	LatencyUsage,
	ModelLatency,
	OverallLatency,
} from "../../usage-payload";
import { expectNoAxeViolations } from "../a11y.fixtures.js";
import {
	LABELS,
	SORTABLE_MODELS,
	sortableLabel,
} from "../lib/latency.fixtures.js";
import { LATENCY_BUCKET_LABELS } from "../lib/latencyBuckets";
import {
	DESKTOP,
	PHONE,
	restoreScreenWidthAfterEach,
	setScreenWidth,
} from "../screenWidth.fixtures.js";
import { pressKey } from "../sortPress.fixtures.js";
import { LatencySection } from "./LatencySection";

afterEach(cleanup);
restoreScreenWidthAfterEach();

const bareId = (key: string) => key.slice(key.indexOf("/") + 1);

const model = (
	over: Partial<ModelLatency> & { model: string },
): ModelLatency => ({
	provider: "p",
	responses: 1,
	p50: 1_000,
	p95: 1_000,
	p99: 1_000,
	...over,
});

const source = (
	name: string,
	responses: number,
	timed: number,
): LatencySource => ({ source: name, responses, timed });

// The tiles are the subject of their own tests; the rest leave `overall` out, and get the one a
// real payload carries: none when no model is listed, otherwise a pooled figure over their responses.
const renderSection = (
	latency: Omit<LatencyUsage, "overall" | "buckets"> & {
		overall?: OverallLatency | null;
		buckets?: number[];
	},
	labelFor: (key: string) => string = bareId,
) =>
	render(
		<LatencySection
			latency={{
				buckets: [
					latency.byModel.reduce((n, m) => n + m.responses, 0),
					0,
					0,
					0,
					0,
					0,
					0,
				],
				overall:
					latency.byModel.length === 0
						? null
						: {
								responses: latency.byModel.reduce((n, m) => n + m.responses, 0),
								p50: 1_000,
								p95: 1_000,
								p99: 1_000,
							},
				...latency,
			}}
			labelFor={labelFor}
			windowLabel="Last 30 days"
		/>,
	);

const section = () => screen.getByRole("region", { name: "Response latency" });

describe("LatencySection", () => {
	it("lists each model's responses and p50, p95 and p99 as durations, in the order given", () => {
		renderSection({
			sources: [source("opencode", 40, 40)],
			byModel: [
				model({
					model: "slow",
					responses: 30,
					p50: 2_500,
					p95: 12_340,
					p99: 90_000,
				}),
				model({
					model: "fast",
					responses: 10,
					p50: 180,
					p95: 850,
					p99: 1_000,
				}),
			],
		});
		expect(
			screen.getByRole("heading", { name: "Response latency" }),
		).toBeTruthy();
		const rows = screen.getAllByRole("row");
		expect(
			within(rows[0] as HTMLElement)
				.getAllByRole("columnheader")
				.map((cell) => cell.textContent),
		).toEqual(["Model", "Responses", "p50", "p95", "p99"]);
		expect(
			rows.slice(1).map((row) =>
				within(row)
					.getAllByRole("cell")
					.map((cell) => cell.textContent),
			),
		).toEqual([
			["slow", "30", "2.5 s", "12.3 s", "1 min 30 s"],
			["fast", "10", "180 ms", "850 ms", "1.0 s"],
		]);
	});

	it("names each model through the page's labeler, so a clashing id shows its provider", () => {
		renderSection(
			{
				sources: [source("opencode", 2, 2)],
				byModel: [
					model({ provider: "a", model: "dup" }),
					model({ provider: "b", model: "dup" }),
				],
			},
			(key) => key,
		);
		expect(
			screen
				.getAllByRole("row")
				.slice(1)
				.map((row) => within(row).getAllByRole("cell")[0]?.textContent),
		).toEqual(["a/dup", "b/dup"]);
	});

	it("names the window it covers", () => {
		renderSection({
			sources: [source("opencode", 1, 1)],
			byModel: [model({ model: "m" })],
		});
		expect(section().textContent).toContain("Last 30 days");
	});

	it("says how many of each reporting source's responses had a duration", () => {
		renderSection({
			sources: [source("claude", 12, 9), source("opencode", 3_000, 2_500)],
			byModel: [model({ model: "m", responses: 2_509 })],
		});
		expect(section().textContent).toContain("Claude Code: 9 of 12 responses");
		expect(section().textContent).toContain(
			"opencode: 2,500 of 3,000 responses",
		);
	});

	it("lists a source with no duration data as not reported, never as zero, and shows no figures for it", () => {
		renderSection({
			sources: [source("opencode", 5, 5), source("other", 7, 0)],
			byModel: [model({ model: "m", responses: 5 })],
		});
		expect(section().textContent).toContain("other: not reported");
		expect(section().textContent).toContain("opencode: 5 of 5 responses");
		expect(section().textContent).not.toMatch(/NaN/);
		// No figures appear next to "other": nothing after its name but the note.
		expect(section().textContent).not.toMatch(/other\s*:?\s*\d/);
	});

	it("shows a source the page does not know as its id", () => {
		renderSection({
			sources: [source("zed", 4, 3)],
			byModel: [model({ model: "m", responses: 3 })],
		});
		expect(section().textContent).toContain("zed: 3 of 4 responses");
	});

	it("says the figures pool every source, and that sources time a response differently", () => {
		renderSection({
			sources: [source("opencode", 1, 1)],
			byModel: [model({ model: "m" })],
		});
		expect(section().textContent).toContain("pool every source");
		expect(section().textContent).toContain("creation to completion");
		expect(section().textContent).toContain("last line");
	});

	it("when no source in the window has durations, says so, with no table, no zero and no percentages", () => {
		renderSection({
			sources: [source("claude", 4, 0), source("other", 2, 0)],
			byModel: [],
		});
		expect(
			screen.getByRole("heading", { name: "Response latency" }),
		).toBeTruthy();
		expect(section().textContent).toContain(
			"No source in this window reports how long a response took",
		);
		expect(section().textContent).toContain("Claude Code: not reported");
		expect(section().textContent).toContain("other: not reported");
		expect(section().textContent).not.toContain("0 of 4");
		expect(screen.queryByRole("table")).toBeNull();
		expect(screen.queryByRole("img")).toBeNull();
		expect(section().textContent).not.toContain("Response time distribution");
		expect(section().textContent).not.toMatch(/\b0 (ms|s)\b|NaN|%/);
	});

	it("when the window has no responses at all, says that instead, with no table", () => {
		renderSection({ sources: [], byModel: [] });
		expect(
			screen.getByRole("heading", { name: "Response latency" }),
		).toBeTruthy();
		expect(section().textContent).toContain("No responses in this window");
		expect(section().textContent).not.toContain("No source in this window");
		expect(section().textContent).not.toContain("not reported");
		expect(screen.queryByRole("table")).toBeNull();
		expect(screen.queryByRole("region", { name: /^Overall p/ })).toBeNull();
		expect(screen.queryByRole("img")).toBeNull();
		expect(section().textContent).not.toContain("Response time distribution");
	});

	describe("response time distribution", () => {
		const TITLE = "Response time distribution";
		// The six edge durations 1,999 ms .. 80,000 ms, and two untimed responses.
		const BUCKETS = [1, 2, 1, 0, 0, 1, 1];
		const timedWindow = (buckets = BUCKETS) => ({
			sources: [source("opencode", 8, 6), source("claude", 2, 0)],
			byModel: [model({ model: "m", responses: 6 })],
			buckets,
		});
		const chart = () =>
			screen.getByRole("img", { name: new RegExp(`^${TITLE}`) });
		const openTable = async () => {
			const summary = screen.getByText(`${TITLE} data table`);
			const details = summary.closest("details") as HTMLDetailsElement;
			if (!details.open) fireEvent.click(summary);
			await waitFor(() =>
				expect(details.querySelector("table")).not.toBeNull(),
			);
			return [...details.querySelectorAll("tr")].map((row) =>
				[...row.querySelectorAll("th, td")].map((cell) => cell.textContent),
			);
		};

		it("is titled, with a summary of the timed responses and the fullest bucket as its accessible name", () => {
			renderSection(timedWindow());
			expect(within(section()).getByText(TITLE)).toBeTruthy();
			expect(chart().getAttribute("aria-label")).toBe(
				"Response time distribution: 6 timed responses, most in 2 to 5 s with 2 (33.3%). The data table below has every bucket.",
			);
		});

		it("lists all seven buckets in order in the data table, with counts and shares, empty ones too", async () => {
			renderSection(timedWindow());
			expect(await openTable()).toEqual([
				["Response time", "Responses", "Share"],
				["Under 2 s", "1", "16.7%"],
				["2 to 5 s", "2", "33.3%"],
				["5 to 10 s", "1", "16.7%"],
				["10 to 20 s", "0", "0.0%"],
				["20 to 40 s", "0", "0.0%"],
				["40 to 80 s", "1", "16.7%"],
				["80 s and over", "1", "16.7%"],
			]);
		});

		it("counts the timed responses, not the 8 responses of the window, and not equal-width bins", async () => {
			renderSection(timedWindow());
			const rows = (await openTable()).slice(1);
			const counts = rows.map((row) => Number(row[1]));
			expect(counts.reduce((a, b) => a + b, 0)).toBe(6);
			// Equal-width bins from zero to the slowest response would put four of the six in one.
			expect(Math.max(...counts)).toBe(2);
			expect(chart().getAttribute("aria-label")).toContain("6 timed responses");
		});

		it("draws a bar for each bucket that has a response, labelled with its count, and a place for every bucket on the axis", () => {
			const { container } = renderSection(timedWindow());
			expect(
				container.querySelectorAll(".recharts-bar-rectangle"),
			).toHaveLength(5);
			expect(
				[
					...container.querySelectorAll(
						".recharts-xAxis-tick-labels .recharts-cartesian-axis-tick-value",
					),
				].map((tick) => tick.textContent),
			).toEqual(LATENCY_BUCKET_LABELS);
			expect(
				[...container.querySelectorAll(".recharts-label-list text")].map(
					(label) => label.textContent,
				),
			).toEqual(["1", "2", "1", "1", "1"]);
		});

		it("says 'response' for one timed response", () => {
			renderSection(timedWindow([0, 0, 0, 0, 0, 0, 1]));
			expect(chart().getAttribute("aria-label")).toContain(
				"1 timed response, most in 80 s and over",
			);
		});

		it("is not a keyboard stop of its own: nothing inside the drawing takes focus", () => {
			renderSection(timedWindow());
			const stops = [
				...chart().querySelectorAll(
					"a[href], button, input, select, textarea, [tabindex], [contenteditable]",
				),
			].filter((el) => Number(el.getAttribute("tabindex") ?? 0) >= 0);
			expect(stops).toEqual([]);
			expect(chart().getAttribute("tabindex")).toBeNull();
		});

		it("passes axe with its data table open", async () => {
			const { container } = renderSection(timedWindow());
			await openTable();
			await expectNoAxeViolations(container);
		});
	});

	describe("overall tiles", () => {
		const overall: OverallLatency = {
			responses: 2_509,
			p50: 1_000,
			p95: 12_340,
			p99: 90_000,
		};
		const timedWindow = (extra: Partial<LatencyUsage> = {}) => ({
			sources: [source("opencode", 3_000, 2_509)],
			byModel: [model({ model: "m", responses: 2_509 })],
			overall,
			...extra,
		});

		it("shows p50, p95 and p99 over the whole window as three labelled tiles, each saying how many timed responses it is over", () => {
			renderSection(timedWindow());
			const tiles = [
				["Overall p50", "1.0 s"],
				["Overall p95", "12.3 s"],
				["Overall p99", "1 min 30 s"],
			] as const;
			for (const [name, figure] of tiles) {
				const tile = within(section()).getByRole("region", { name });
				expect(within(tile).getByText(figure)).toBeTruthy();
				expect(tile.textContent).toContain("over 2,509 timed responses");
			}
		});

		it("says 'response' for a single timed response", () => {
			renderSection(
				timedWindow({
					overall: { responses: 1, p50: 180, p95: 180, p99: 180 },
				}),
			);
			const tile = within(section()).getByRole("region", {
				name: "Overall p50",
			});
			expect(tile.textContent).toContain("180 ms");
			expect(tile.textContent).toContain("over 1 timed response");
			expect(tile.textContent).not.toContain("responses");
		});

		it("puts the tiles after the caption about sources timing differently and before the table", () => {
			renderSection(timedWindow());
			const text = section().textContent as string;
			const caption = text.indexOf("creation to completion");
			const firstTile = text.indexOf("Overall p50");
			expect(caption).toBeGreaterThan(-1);
			expect(firstTile).toBeGreaterThan(caption);
			const tile = within(section()).getByRole("region", {
				name: "Overall p50",
			});
			const table = screen.getByRole("table");
			expect(
				tile.compareDocumentPosition(table) & Node.DOCUMENT_POSITION_FOLLOWING,
			).toBeTruthy();
		});

		it("passes axe with the tiles on show", async () => {
			const { container } = renderSection(timedWindow());
			await expectNoAxeViolations(container);
		});
	});
});

// Four models, most timed responses first, each column ranking them differently (see
// lib/latency.fixtures.ts). The model with the fewest responses, alpha, has the highest p95. The
// page's labeler names them so that A to Z by name is no order the ids or figures give.
const SORTABLE: LatencyUsage = {
	sources: [source("opencode", 210, 210)],
	byModel: SORTABLE_MODELS,
	overall: { responses: 210, p50: 500, p95: 2_000, p99: 9_000 },
	buckets: [200, 10, 0, 0, 0, 0, 0],
};
const nameOf = sortableLabel;
// The model id behind each label the table shows.
const BY_NAME: Record<string, string> = Object.fromEntries(
	Object.entries(LABELS).map(([key, label]) => [
		label,
		key.split("/")[1] as string,
	]),
);
const LATENCY_COLUMNS = ["Model", "Responses", "p50", "p95", "p99"] as const;

const header = (name: string) =>
	within(section()).getByRole("columnheader", { name });
const sortButton = (name: string) =>
	within(header(name)).getByRole("button", { name });
const dataRows = () => screen.getAllByRole("row").slice(1);
const cellsOf = (row: HTMLElement) =>
	within(row)
		.getAllByRole("cell")
		.map((cell) => cell.textContent ?? "");
const shown = () =>
	dataRows().map((row) => BY_NAME[cellsOf(row)[0] as string] as string);

describe("LatencySection, sorting", () => {
	it("starts in the order given, most responses first, with no header sorted", () => {
		renderSection(SORTABLE, nameOf);
		expect(shown()).toEqual(["delta", "bravo", "charlie", "alpha"]);
		for (const cell of screen.getAllByRole("columnheader")) {
			expect(cell.getAttribute("aria-sort")).toBeNull();
		}
	});

	it.each([
		["Model", "ascending", ["charlie", "bravo", "alpha", "delta"]],
		["Responses", "descending", ["delta", "bravo", "charlie", "alpha"]],
		["p50", "descending", ["charlie", "delta", "bravo", "alpha"]],
		["p95", "descending", ["alpha", "bravo", "delta", "charlie"]],
		["p99", "descending", ["bravo", "alpha", "charlie", "delta"]],
	] as const)(
		"sorts by %s on the first press (A to Z for the model, largest first for figures), ties in the given order",
		(name, aria, expected) => {
			renderSection(SORTABLE, nameOf);
			fireEvent.click(sortButton(name));
			expect(header(name).getAttribute("aria-sort")).toBe(aria);
			expect(shown()).toEqual(expected);
		},
	);

	it("reverses p95 on the next press, ties still in the given order", () => {
		renderSection(SORTABLE, nameOf);
		fireEvent.click(sortButton("p95"));
		fireEvent.click(sortButton("p95"));
		expect(header("p95").getAttribute("aria-sort")).toBe("ascending");
		expect(shown()).toEqual(["delta", "charlie", "bravo", "alpha"]);
	});

	it("moves aria-sort to the header last pressed, and starts it at its own first direction", () => {
		renderSection(SORTABLE, nameOf);
		fireEvent.click(sortButton("p99"));
		fireEvent.click(sortButton("p99"));
		fireEvent.click(sortButton("Model"));
		expect(header("p99").getAttribute("aria-sort")).toBeNull();
		expect(header("Model").getAttribute("aria-sort")).toBe("ascending");
		fireEvent.click(sortButton("p99"));
		expect(header("p99").getAttribute("aria-sort")).toBe("descending");
	});

	it.each([
		["Enter", "Enter"],
		["Space", " "],
	] as const)("sorts with %s and keeps focus on the header", (_name, key) => {
		renderSection(SORTABLE, nameOf);
		pressKey(sortButton("p95"), key);
		expect(header("p95").getAttribute("aria-sort")).toBe("descending");
		expect(shown()[0]).toBe("alpha");
		expect(document.activeElement).toBe(sortButton("p95"));
		pressKey(sortButton("p95"), key);
		expect(header("p95").getAttribute("aria-sort")).toBe("ascending");
		expect(shown()[0]).toBe("delta");
		expect(document.activeElement).toBe(sortButton("p95"));
	});

	it("shows the same models with the same figures in every order, and leaves the tiles alone", () => {
		renderSection(SORTABLE, nameOf);
		const key = (row: HTMLElement) => cellsOf(row).join("|");
		const before = dataRows().map(key).sort();
		expect(before).toHaveLength(4);
		const tiles = () =>
			screen
				.getAllByRole("region", { name: /^Overall p/ })
				.map((tile) => tile.textContent);
		const tilesBefore = tiles();
		for (const name of LATENCY_COLUMNS) {
			for (let press = 0; press < 2; press += 1) {
				fireEvent.click(sortButton(name));
				expect(dataRows().map(key).sort()).toEqual(before);
				expect(tiles()).toEqual(tilesBefore);
			}
		}
	});

	it("has no axe violation with a column sorted", async () => {
		const { container } = renderSection(SORTABLE, nameOf);
		fireEvent.click(sortButton("p95"));
		await expectNoAxeViolations(container);
		fireEvent.click(sortButton("Model"));
		await expectNoAxeViolations(container);
	}, 20_000);
});

describe("LatencySection, narrow screens", () => {
	const scroller = () =>
		screen.getByRole("region", {
			name: "Response latency by model, scrollable",
		});

	it("sits its table in a sideways scroller named for the table", () => {
		renderSection({
			byModel: [model({ model: "alpha" })],
			sources: [source("opencode", 1, 1)],
		});
		expect(scroller().style.overflowX).toBe("auto");
		expect(
			within(scroller()).getByRole("table", {
				name: "Response latency by model",
			}),
		).toBeTruthy();
	});

	it.each([
		["a phone's", "0", PHONE],
		["a desktop's", null, DESKTOP],
	])("%s width gives the scroller tabindex %s", (_screen, tabindex, width) => {
		setScreenWidth(width);
		renderSection({
			byModel: [model({ model: "alpha" })],
			sources: [source("opencode", 1, 1)],
		});
		expect(scroller().getAttribute("tabindex")).toBe(tabindex);
	});

	it("has no axe violation on a phone, with the scroller a tab stop", async () => {
		setScreenWidth(PHONE);
		const view = renderSection({
			byModel: [model({ model: "alpha" })],
			sources: [source("opencode", 1, 1)],
		});
		expect(scroller().getAttribute("tabindex")).toBe("0");
		await expectNoAxeViolations(view.container);
	}, 20_000);
});
