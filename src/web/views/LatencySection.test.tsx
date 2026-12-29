// @vitest-environment jsdom
import {
	cleanup,
	fireEvent,
	render,
	screen,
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
import { pressKey } from "../sortPress.fixtures.js";
import { LatencySection } from "./LatencySection";

afterEach(cleanup);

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
	latency: Omit<LatencyUsage, "overall"> & { overall?: OverallLatency | null },
	labelFor: (key: string) => string = bareId,
) =>
	render(
		<LatencySection
			latency={{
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
// latency.test.ts for the same set). The model with the fewest responses, delta, has the highest
// p95. The page's labeler names them so that A to Z by name is no order the ids or figures give.
const SORTABLE: LatencyUsage = {
	sources: [source("opencode", 210, 210)],
	byModel: [
		model({
			model: "alpha",
			responses: 100,
			p50: 500,
			p95: 1_000,
			p99: 1_500,
		}),
		model({
			model: "bravo",
			responses: 50,
			p50: 200,
			p95: 5_000,
			p99: 10_000,
		}),
		model({
			model: "charlie",
			responses: 50,
			p50: 900,
			p95: 1_000,
			p99: 2_000,
		}),
		model({
			model: "delta",
			responses: 10,
			p50: 200,
			p95: 9_000,
			p99: 9_500,
		}),
	],
	overall: { responses: 210, p50: 500, p95: 2_000, p99: 9_000 },
};
const NAMES: Record<string, string> = {
	"p/alpha": "Zulu",
	"p/bravo": "Bravo",
	"p/charlie": "alpha",
	"p/delta": "Delta",
};
const nameOf = (key: string) => NAMES[key] ?? key;
const BY_NAME = {
	Zulu: "alpha",
	Bravo: "bravo",
	alpha: "charlie",
	Delta: "delta",
};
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
	dataRows().map(
		(row) => BY_NAME[cellsOf(row)[0] as keyof typeof BY_NAME] as string,
	);

describe("LatencySection, sorting", () => {
	it("starts in the order given, most responses first, with no header sorted", () => {
		renderSection(SORTABLE, nameOf);
		expect(shown()).toEqual(["alpha", "bravo", "charlie", "delta"]);
		for (const cell of screen.getAllByRole("columnheader")) {
			expect(cell.getAttribute("aria-sort")).toBeNull();
		}
	});

	it("makes a button of each of the five headers, named by its visible text", () => {
		renderSection(SORTABLE, nameOf);
		for (const name of LATENCY_COLUMNS) {
			expect(within(header(name)).getAllByRole("button")).toHaveLength(1);
			fireEvent.click(sortButton(name));
			expect(sortButton(name).textContent?.startsWith(name)).toBe(true);
			expect(sortButton(name).getAttribute("aria-label")).toBeNull();
		}
	});

	it.each([
		["Model", "ascending", ["charlie", "bravo", "delta", "alpha"]],
		["Responses", "descending", ["alpha", "bravo", "charlie", "delta"]],
		["p50", "descending", ["charlie", "alpha", "bravo", "delta"]],
		["p95", "descending", ["delta", "bravo", "alpha", "charlie"]],
		["p99", "descending", ["bravo", "delta", "charlie", "alpha"]],
	] as const)(
		"sorts by %s on the first press (A to Z for the model, largest first for figures), ties in the given order",
		(name, aria, expected) => {
			renderSection(SORTABLE, nameOf);
			fireEvent.click(sortButton(name));
			expect(header(name).getAttribute("aria-sort")).toBe(aria);
			expect(shown()).toEqual(expected);
		},
	);

	it.each([
		["Model", "descending", ["alpha", "delta", "bravo", "charlie"]],
		["Responses", "ascending", ["delta", "bravo", "charlie", "alpha"]],
		["p50", "ascending", ["bravo", "delta", "alpha", "charlie"]],
		["p95", "ascending", ["alpha", "charlie", "bravo", "delta"]],
		["p99", "ascending", ["alpha", "charlie", "delta", "bravo"]],
	] as const)(
		"reverses %s on the next press, ties still in the given order",
		(name, aria, expected) => {
			renderSection(SORTABLE, nameOf);
			fireEvent.click(sortButton(name));
			fireEvent.click(sortButton(name));
			expect(header(name).getAttribute("aria-sort")).toBe(aria);
			expect(shown()).toEqual(expected);
		},
	);

	it("puts the model with the fewest responses and the highest p95 last by default and first after one press of p95", () => {
		renderSection(SORTABLE, nameOf);
		expect(shown().at(-1)).toBe("delta");
		fireEvent.click(sortButton("p95"));
		expect(shown()[0]).toBe("delta");
	});

	it("shows an arrow on the sorted header only, up for ascending and down for descending", () => {
		renderSection(SORTABLE, nameOf);
		fireEvent.click(sortButton("p50"));
		expect(sortButton("p50").textContent).toContain("\u25BC");
		fireEvent.click(sortButton("p50"));
		expect(sortButton("p50").textContent).toContain("\u25B2");
		for (const name of LATENCY_COLUMNS.filter((n) => n !== "p50")) {
			expect(sortButton(name).textContent).toBe(name);
		}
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
		expect(shown()[0]).toBe("delta");
		expect(document.activeElement).toBe(sortButton("p95"));
		pressKey(sortButton("p95"), key);
		expect(header("p95").getAttribute("aria-sort")).toBe("ascending");
		expect(shown()[0]).toBe("alpha");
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
