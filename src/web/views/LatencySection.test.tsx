// @vitest-environment jsdom
import {
	act,
	cleanup,
	fireEvent,
	render,
	screen,
	waitFor,
	within,
} from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import type {
	CacheLatency,
	LatencySource,
	LatencyUsage,
	ModelLatency,
	OverallLatency,
} from "../../usage-payload";
import { expectNoAxeViolations } from "../a11y.fixtures.js";
import {
	cacheLatency,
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
// The sort is kept in the address (myusage-gow.74): every test starts from a bare one, on a fresh
// history entry, so a count of entries can see a push that a test earlier left room for.
beforeEach(() => {
	window.history.pushState(null, "", "/");
});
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

// The tiles, the distribution chart and the cache behaviour table are the subject of their own
// tests; the rest leave `overall`, `buckets` and `byCacheBehavior` out, and get what a real payload
// carries: no pooled figure when no model is listed, otherwise one over their responses, every
// model's responses in the first bucket, and all of them in the "No cache" row.
const renderSection = (
	latency: Omit<LatencyUsage, "overall" | "buckets" | "byCacheBehavior"> & {
		overall?: OverallLatency | null;
		buckets?: number[];
		byCacheBehavior?: CacheLatency[];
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
				byCacheBehavior: cacheLatency(
					latency.byModel.length === 0
						? {}
						: {
								none: {
									responses: latency.byModel.reduce(
										(n, m) => n + m.responses,
										0,
									),
									p50: 1_000,
									p95: 1_000,
									p99: 1_000,
								},
							},
				),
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

// The section has two tables: the per-model one, which the older tests and the sorting read, and
// the one by cache behaviour (myusage-gow.50), read by its own tests below.
const MODEL_TABLE = "Response latency by model";
const CACHE_TABLE = "Response latency by cache behaviour";
const modelTable = () => screen.getByRole("table", { name: MODEL_TABLE });
const cacheTable = () => screen.getByRole("table", { name: CACHE_TABLE });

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
		const rows = within(modelTable()).getAllByRole("row");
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
			within(modelTable())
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
		expect(section().textContent).not.toContain("By cache behaviour");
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
		expect(section().textContent).not.toContain("By cache behaviour");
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

	describe("by cache behaviour", () => {
		const timedWindow = (byCacheBehavior: CacheLatency[]) => ({
			sources: [source("claude", 12, 10), source("codex", 4, 0)],
			byModel: [model({ model: "m", responses: 10 })],
			overall: { responses: 10, p50: 2_500, p95: 3_700, p99: 3_940 },
			byCacheBehavior,
		});
		const cacheScroller = () =>
			screen.getByRole("region", {
				name: "Response latency by cache behaviour, scrollable",
			});
		// Every header and data cell of each row, whichever the behaviour's own cell is.
		const rowsOf = () =>
			within(cacheTable())
				.getAllByRole("row")
				.map((row) =>
					[...row.querySelectorAll("th, td")].map((cell) => cell.textContent),
				);

		it("is a second table in the card, titled 'By cache behaviour', after the per-model table, with a name that tells it from that one", () => {
			renderSection(timedWindow(cacheLatency()));
			expect(within(section()).getByText("By cache behaviour")).toBeTruthy();
			expect(screen.getAllByRole("table")).toHaveLength(2);
			expect(
				modelTable().compareDocumentPosition(cacheTable()) &
					Node.DOCUMENT_POSITION_FOLLOWING,
			).toBeTruthy();
		});

		it("lists the four rows in order, No cache, Cache hit, Mixed, Cache miss, with responses and p50, p95 and p99 as durations", () => {
			renderSection(
				timedWindow(
					cacheLatency({
						none: { responses: 3, p50: 180, p95: 850, p99: 1_000 },
						hit: { responses: 5_000, p50: 2_500, p95: 12_340, p99: 90_000 },
						mixed: { responses: 1, p50: 1_000, p95: 1_000, p99: 1_000 },
						miss: { responses: 12, p50: 7_000, p95: 61_000, p99: 120_000 },
					}),
				),
			);
			expect(rowsOf()).toEqual([
				["Behaviour", "Responses", "p50", "p95", "p99"],
				["No cache", "3", "180 ms", "850 ms", "1.0 s"],
				["Cache hit", "5,000", "2.5 s", "12.3 s", "1 min 30 s"],
				["Mixed", "1", "1.0 s", "1.0 s", "1.0 s"],
				["Cache miss", "12", "7.0 s", "1 min 1 s", "2 min 0 s"],
			]);
		});

		it("reads 0 and '-' for a class with no timed response, and keeps the row", () => {
			renderSection(
				timedWindow(
					cacheLatency({
						hit: { responses: 10, p50: 2_500, p95: 3_700, p99: 3_940 },
					}),
				),
			);
			expect(rowsOf().slice(1)).toEqual([
				["No cache", "0", "-", "-", "-"],
				["Cache hit", "10", "2.5 s", "3.7 s", "3.9 s"],
				["Mixed", "0", "-", "-", "-"],
				["Cache miss", "0", "-", "-", "-"],
			]);
		});

		it("would fail if faked: one response a class, 1 s to 4 s, each row reads 1 response and its own duration three times", () => {
			// The window's pooled figures are 2.5 s, 3.9 s and 4.0 s (the per-model row and the tiles); a row that shows
			// those, or the one model's figures, is not its own class's.
			renderSection({
				sources: [source("claude", 4, 4)],
				byModel: [
					model({
						model: "only",
						responses: 4,
						p50: 2_500,
						p95: 3_850,
						p99: 3_970,
					}),
				],
				overall: { responses: 4, p50: 2_500, p95: 3_850, p99: 3_970 },
				byCacheBehavior: cacheLatency({
					none: { responses: 1, p50: 1_000, p95: 1_000, p99: 1_000 },
					hit: { responses: 1, p50: 2_000, p95: 2_000, p99: 2_000 },
					mixed: { responses: 1, p50: 3_000, p95: 3_000, p99: 3_000 },
					miss: { responses: 1, p50: 4_000, p95: 4_000, p99: 4_000 },
				}),
			});
			expect(rowsOf().slice(1)).toEqual([
				["No cache", "1", "1.0 s", "1.0 s", "1.0 s"],
				["Cache hit", "1", "2.0 s", "2.0 s", "2.0 s"],
				["Mixed", "1", "3.0 s", "3.0 s", "3.0 s"],
				["Cache miss", "1", "4.0 s", "4.0 s", "4.0 s"],
			]);
		});

		it("keeps the order whatever the figures: rows are not sorted by response count", () => {
			renderSection(
				timedWindow(
					cacheLatency({
						none: { responses: 1, p50: 9_000, p95: 9_000, p99: 9_000 },
						miss: { responses: 99, p50: 100, p95: 100, p99: 100 },
					}),
				),
			);
			expect(rowsOf().map((row) => row[0])).toEqual([
				"Behaviour",
				"No cache",
				"Cache hit",
				"Mixed",
				"Cache miss",
			]);
		});

		it("gives each of the four rules, pairing its label with its threshold, and says only responses with a recorded time are counted", () => {
			renderSection(timedWindow(cacheLatency()));
			const text = section().textContent as string;
			expect(text).toMatch(/No cache:[^.]*none\./);
			expect(text).toMatch(/Cache hit:[^.]*under 10%/);
			expect(text).toMatch(/Mixed:[^.]*10%[^.]*80%/);
			expect(text).toMatch(/Cache miss:[^.]*over 80%/);
			expect(text).toMatch(/recorded time/);
		});

		it("sits in its own sideways scroller named for the table, a tab stop on a phone", () => {
			setScreenWidth(PHONE);
			renderSection(timedWindow(cacheLatency()));
			expect(cacheScroller().style.overflowX).toBe("auto");
			expect(cacheScroller().getAttribute("tabindex")).toBe("0");
			expect(
				within(cacheScroller()).getByRole("table", { name: CACHE_TABLE }),
			).toBeTruthy();
		});

		it("is not changed by sorting the per-model table", () => {
			renderSection(SORTABLE, nameOf);
			const before = rowsOf();
			fireEvent.click(sortButton("p95"));
			expect(rowsOf()).toEqual(before);
		});

		it("passes axe with the table on show", async () => {
			const { container } = renderSection(
				timedWindow(
					cacheLatency({
						none: { responses: 3, p50: 180, p95: 850, p99: 1_000 },
						hit: { responses: 7, p50: 2_500, p95: 3_700, p99: 3_940 },
					}),
				),
			);
			expect(cacheTable()).toBeTruthy();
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
			const table = modelTable();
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
	byCacheBehavior: cacheLatency({
		hit: { responses: 210, p50: 500, p95: 2_000, p99: 9_000 },
	}),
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
	within(modelTable()).getByRole("columnheader", { name });
const sortButton = (name: string) =>
	within(header(name)).getByRole("button", { name });
const dataRows = () => within(modelTable()).getAllByRole("row").slice(1);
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
		for (const cell of within(modelTable()).getAllByRole("columnheader")) {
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

// The table's sort is kept in the address (myusage-gow.74), as `latency=<column>.<asc|desc>`, so a
// pick of another window or source (which unmounts the section), a refresh and a reload keep it.
describe("LatencySection: the sort kept in the address", () => {
	const at = (search: string) =>
		window.history.replaceState(null, "", `/${search}`);
	const popstate = () =>
		act(() => {
			window.dispatchEvent(new PopStateEvent("popstate"));
		});

	it("opens sorted as the address says: aria-sort on the header and the rows in that order", () => {
		at("?latency=p95.desc");
		renderSection(SORTABLE, nameOf);
		expect(header("p95").getAttribute("aria-sort")).toBe("descending");
		expect(shown()).toEqual(["alpha", "bravo", "delta", "charlie"]);
		cleanup();
		at("?latency=p95.asc");
		renderSection(SORTABLE, nameOf);
		expect(header("p95").getAttribute("aria-sort")).toBe("ascending");
		expect(shown()).toEqual(["delta", "charlie", "bravo", "alpha"]);
	});

	it("a press writes the sort on the same history entry, and every other parameter stays", () => {
		at("?window=7d&source=claude&keep=1#latency");
		renderSection(SORTABLE, nameOf);
		const entries = window.history.length;
		fireEvent.click(sortButton("p95"));
		expect(window.location.search).toBe(
			"?window=7d&source=claude&keep=1&latency=p95.desc",
		);
		expect(window.location.hash).toBe("#latency");
		expect(window.history.length).toBe(entries);
		expect(shown()).toEqual(["alpha", "bravo", "delta", "charlie"]);
		fireEvent.click(sortButton("p95"));
		expect(window.location.search).toBe(
			"?window=7d&source=claude&keep=1&latency=p95.asc",
		);
		expect(window.history.length).toBe(entries);
		expect(header("p95").getAttribute("aria-sort")).toBe("ascending");
		expect(shown()).toEqual(["delta", "charlie", "bravo", "alpha"]);
	});

	it("a press leaves another table's sort in the address", () => {
		at("?projects=tokens.desc");
		renderSection(SORTABLE, nameOf);
		fireEvent.click(sortButton("p95"));
		expect(window.location.search).toBe(
			"?projects=tokens.desc&latency=p95.desc",
		);
	});

	it("the default order writes no parameter: the bare address stays bare", () => {
		renderSection(SORTABLE, nameOf);
		expect(window.location.search).toBe("");
		expect(shown()).toEqual(["delta", "bravo", "charlie", "alpha"]);
		for (const cell of within(modelTable()).getAllByRole("columnheader")) {
			expect(cell.getAttribute("aria-sort")).toBeNull();
		}
	});

	it("a popstate alone reorders the rows and moves aria-sort", () => {
		renderSection(SORTABLE, nameOf);
		expect(shown()).toEqual(["delta", "bravo", "charlie", "alpha"]);
		at("?latency=p95.desc");
		popstate();
		expect(header("p95").getAttribute("aria-sort")).toBe("descending");
		expect(shown()).toEqual(["alpha", "bravo", "delta", "charlie"]);
		at("?latency=p95.asc");
		popstate();
		expect(header("p95").getAttribute("aria-sort")).toBe("ascending");
		expect(shown()).toEqual(["delta", "charlie", "bravo", "alpha"]);
		at("");
		popstate();
		expect(header("p95").getAttribute("aria-sort")).toBeNull();
		expect(shown()).toEqual(["delta", "bravo", "charlie", "alpha"]);
	});

	it.each([
		"?latency=bogus.desc",
		"?latency=p95.up",
		"?latency=p95",
		"?latency=",
	])(
		"%s opens in the default order, with no header sorted, and leaves the address alone",
		(search) => {
			at(`${search}&window=7d`);
			const entries = window.history.length;
			renderSection(SORTABLE, nameOf);
			expect(shown()).toEqual(["delta", "bravo", "charlie", "alpha"]);
			for (const cell of within(modelTable()).getAllByRole("columnheader")) {
				expect(cell.getAttribute("aria-sort")).toBeNull();
			}
			expect(window.location.search).toBe(`${search}&window=7d`);
			expect(window.history.length).toBe(entries);
		},
	);

	it("a section mounted afresh (as the dashboard is at every window pick) opens on the sort chosen", () => {
		const first = renderSection(SORTABLE, nameOf);
		fireEvent.click(sortButton("p95"));
		first.unmount();
		renderSection(SORTABLE, nameOf);
		expect(header("p95").getAttribute("aria-sort")).toBe("descending");
		expect(shown()).toEqual(["alpha", "bravo", "delta", "charlie"]);
	});
});
