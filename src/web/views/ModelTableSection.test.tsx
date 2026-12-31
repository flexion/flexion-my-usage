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
import { StrictMode, useState } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type {
	DayBucket,
	ModelTotals,
	PreviousModelTotals,
	PricedTokens,
	RateCard,
} from "../../usage-payload";
import { expectNoAxeViolations } from "../a11y.fixtures.js";
import { STACK_COLORS } from "../lib/chartTheme";
import {
	bucket,
	WINDOW as FIVE_DAYS,
	totals,
} from "../lib/modelSeries.fixtures.js";
import { type ModelRow, modelLabeler, rankModels } from "../lib/modelStacks";
import { neverLoadDay } from "../loadDay.fixtures.js";
import { pressMatchKey } from "../pressMatch.fixtures.js";
import { DayDetail } from "./DayDetail";
import { ModelTableSection } from "./ModelTableSection";

// The rank is kept in the address (myusage-gow.73): every test starts from a bare one, on a fresh
// history entry, so a count of entries can see a push that a test earlier left room for.
beforeEach(() => {
	window.history.pushState(null, "", "/");
});
afterEach(cleanup);
afterEach(() => {
	document.body.style.paddingRight = "";
});

function row(
	model: string,
	notionalCost: number,
	tokens: number,
	unpricedTokens = 0,
	responses = 1,
): ModelRow {
	return {
		key: `p/${model}`,
		provider: "p",
		model,
		notionalCost,
		tokens,
		unpricedTokens,
		responses,
	};
}

const label = (key: string) => key.replace(/^p\//, "");

// Deliberately not the app's default window label, so a hard-coded label cannot pass.
const WINDOW = "Last 7 days";

function section(
	models: ModelRow[],
	labelFor = label,
	days: DayBucket[] = [],
	previous: PreviousModelTotals[] = [],
	previousDays = 7,
	rates: RateCard[] = [],
	pricedTokens: PricedTokens[] = [],
	sameTimeOfDay = false,
) {
	return render(
		<ModelTableSection
			days={days}
			models={models}
			rates={rates}
			pricedTokens={pricedTokens}
			labelFor={labelFor}
			windowLabel={WINDOW}
			previous={previous}
			previousDays={previousDays}
			sameTimeOfDay={sameTimeOfDay}
		/>,
	);
}

/** The By Model table: the first, ahead of the data table an open model drawer carries. */
const modelTable = () => screen.getAllByRole("table")[0] as HTMLElement;

/** Each row's cells' text, header row first, in every column: the sixth is "vs previous". */
const allCells = () =>
	within(modelTable())
		.getAllByRole("row")
		.map((r) =>
			within(r)
				.getAllByRole(r.querySelector("th") ? "columnheader" : "cell")
				.map((c) => c.textContent ?? ""),
		);

/**
 * Each row's figure cells, header row first: [Model, Responses, Tokens, Notional cost, Share].
 * The "vs previous" column is read on its own (see "the vs previous column").
 */
const table = () => allCells().map((cells) => cells.slice(0, 5));

const bodyLabels = () =>
	table()
		.slice(1)
		.map((cells) => cells[0]);

const rowTexts = () =>
	within(modelTable())
		.getAllByRole("row")
		.map((r) => r.textContent ?? "");

const familyButton = (name: string) =>
	screen.getByRole("button", { name: new RegExp(`^${name}$`) });

const rankBy = (name: "Cost" | "Tokens" | "Responses") =>
	fireEvent.click(screen.getByRole("button", { name }));

const sortedColumn = () =>
	within(modelTable())
		.getAllByRole("columnheader")
		.filter((th) => th.getAttribute("aria-sort") !== null)
		.map((th) => [th.textContent, th.getAttribute("aria-sort")]);

// Sonnet (two versions) totals $5, Opus (one model) $3: 8 overall. Opus has the most responses.
const sonnetAndOpus = () => [
	row("claude-sonnet-4-5", 4, 1_000, 0, 6),
	row("claude-sonnet-4", 1, 500, 0, 3),
	row("claude-opus-4-1", 3, 20, 0, 10),
];

// Every model moves each KPI's displayed total: leave out any one (the unpriced one included,
// whose 6,000 tokens turn 3.45M into 3.46M) and the figure changes.
const kpiModels = () => [
	row("claude-opus-4-1", 4, 3_000_000, 0, 4_000),
	row("claude-sonnet-4-5", 2, 400_000, 0, 300),
	row("claude-sonnet-4", 1, 50_000, 0, 20),
	row("mystery", 0, 6_000, 6_000, 1),
];

const shows = (text: string) => rowTexts().some((t) => t.includes(text));

describe("ModelTableSection", () => {
	it("a family of one model stays a plain row labelled by labelFor: label, responses, tokens, cost, share, no family toggle", () => {
		section(
			[
				row("claude-opus-4-1", 3, 1_500, 0, 1_200),
				row("claude-haiku-4-5", 1, 20),
			],
			(key) => `label<${key}>`,
		);
		expect(table()).toEqual([
			["Model", "Responses", "Tokens", "Notional cost", "Share"],
			["label<p/claude-opus-4-1>", "1,200", "1.5k", "$3.00", "75.0%"],
			["label<p/claude-haiku-4-5>", "1", "20", "$1.00", "25.0%"],
		]);
		// No family, so no toggle: the only [aria-expanded] are the model drawer's own buttons.
		expect(document.querySelectorAll("[aria-expanded]")).toHaveLength(
			screen.getAllByRole("button", { name: /, show model details$/ }).length,
		);
	});

	it("shows the window's responses and tokens as KPIs, summed over every model, priced or not", () => {
		section(kpiModels());
		const responses = screen.getByRole("region", {
			name: "Responses in By model",
		});
		expect(responses.textContent).toContain("4,321");
		expect(responses.textContent).toContain(WINDOW);
		const tokens = screen.getByRole("region", { name: "Tokens" });
		expect(tokens.textContent).toContain("3.46M");
		expect(tokens.textContent).toContain(WINDOW);
	});

	it("names the figure Responses and calls nothing in the section Invocations", () => {
		const { container } = section(kpiModels());
		expect(
			screen.getByRole("region", { name: "Responses in By model" }).textContent,
		).toMatch(/^Responses/);
		expect(container.innerHTML).not.toMatch(/invocations/i);
		expect(screen.queryByRole("region", { name: "Invocations" })).toBeNull();
	});

	it("separates thousands in the responses KPI", () => {
		section([row("claude-opus-4-1", 1, 10, 0, 1_234_567)]);
		expect(
			screen.getByRole("region", { name: "Responses in By model" }).textContent,
		).toContain("1,234,567");
	});

	it("ranks by cost to begin with, and marks the cost column as the sorted one", () => {
		section(sonnetAndOpus());
		expect(
			screen
				.getAllByRole("button", { pressed: true })
				.map((b) => b.textContent),
		).toEqual(["Cost"]);
		expect(sortedColumn()).toEqual([["Notional cost", "descending"]]);
		expect(bodyLabels()).toEqual(["Claude Sonnet", "claude-opus-4-1"]);
	});

	it("offers Cost, Tokens and Responses to rank by, as one named group", () => {
		section(sonnetAndOpus());
		const group = screen.getByRole("group", { name: "Rank by" });
		expect(
			within(group)
				.getAllByRole("button")
				.map((b) => b.textContent),
		).toEqual(["Cost", "Tokens", "Responses"]);
	});

	it("a multi-version family gets one collapsed row with summed responses, tokens, cost and share", () => {
		section(sonnetAndOpus());
		expect(table().slice(1)).toEqual([
			["Claude Sonnet", "9", "1.5k", "$5.00", "62.5%"],
			["claude-opus-4-1", "10", "20", "$3.00", "37.5%"],
		]);
		expect(shows("claude-sonnet-4")).toBe(false);
		expect(familyButton("Claude Sonnet").getAttribute("aria-expanded")).toBe(
			"false",
		);
	});

	it("ranking by tokens reorders the rows and takes the share of tokens", () => {
		section([
			row("claude-opus-4-1", 9, 100, 0, 5),
			row("claude-haiku-4-5", 1, 300, 0, 5),
		]);
		expect(bodyLabels()).toEqual(["claude-opus-4-1", "claude-haiku-4-5"]);
		rankBy("Tokens");
		expect(bodyLabels()).toEqual(["claude-haiku-4-5", "claude-opus-4-1"]);
		expect(table().slice(1)).toEqual([
			["claude-haiku-4-5", "5", "300", "$1.00", "75.0%"],
			["claude-opus-4-1", "5", "100", "$9.00", "25.0%"],
		]);
		expect(sortedColumn()).toEqual([["Tokens", "descending"]]);
		expect(
			screen
				.getAllByRole("button", { pressed: true })
				.map((b) => b.textContent),
		).toEqual(["Tokens"]);
	});

	it("ranking by responses reorders families and, inside a family, versions that cost order puts the other way", () => {
		section([
			row("claude-sonnet-4-5", 4, 1_000, 0, 3),
			row("claude-sonnet-4", 1, 500, 0, 6),
			row("claude-opus-4-1", 3, 20, 0, 10),
		]);
		fireEvent.click(familyButton("Claude Sonnet"));
		expect(bodyLabels()).toEqual([
			"Claude Sonnet",
			"claude-sonnet-4-5",
			"claude-sonnet-4",
			"claude-opus-4-1",
		]);
		rankBy("Responses");
		expect(sortedColumn()).toEqual([["Responses", "descending"]]);
		expect(table().slice(1)).toEqual([
			["claude-opus-4-1", "10", "20", "$3.00", "52.6%"],
			["Claude Sonnet", "9", "1.5k", "$5.00", "47.4%"],
			["claude-sonnet-4", "6", "500", "$1.00", "31.6%"],
			["claude-sonnet-4-5", "3", "1.0k", "$4.00", "15.8%"],
		]);
		rankBy("Cost");
		expect(sortedColumn()).toEqual([["Notional cost", "descending"]]);
		expect(bodyLabels()).toEqual([
			"Claude Sonnet",
			"claude-sonnet-4-5",
			"claude-sonnet-4",
			"claude-opus-4-1",
		]);
	});

	it("keeps the KPIs the same whichever measure ranks the table", () => {
		section(kpiModels());
		for (const measure of ["Cost", "Tokens", "Responses"] as const) {
			rankBy(measure);
			expect(
				screen.getByRole("region", { name: "Responses in By model" })
					.textContent,
			).toContain("4,321");
			expect(
				screen.getByRole("region", { name: "Tokens" }).textContent,
			).toContain("3.46M");
		}
	});

	it("draws each row's share as a bar filled to the share, and says the measure it is a share of", () => {
		section(sonnetAndOpus());
		const bars = screen.getAllByRole("meter");
		expect(bars.map((bar) => bar.getAttribute("aria-label"))).toEqual([
			"Claude Sonnet share of cost",
			"claude-opus-4-1 share of cost",
		]);
		expect(bars.map((bar) => bar.getAttribute("value"))).toEqual([
			"62.5",
			"37.5",
		]);
		rankBy("Responses");
		const byResponses = screen.getAllByRole("meter");
		expect(byResponses.map((bar) => bar.getAttribute("aria-label"))).toEqual([
			"claude-opus-4-1 share of responses",
			"Claude Sonnet share of responses",
		]);
		expect(byResponses.map((bar) => bar.getAttribute("value"))).toEqual([
			"52.6",
			"47.4",
		]);
		rankBy("Tokens");
		expect(
			screen.getAllByRole("meter")[0]?.getAttribute("aria-label"),
		).toContain("share of tokens");
	});

	it("a family's expanded versions each get a bar of their own share", () => {
		section(sonnetAndOpus());
		fireEvent.click(familyButton("Claude Sonnet"));
		const bars = screen.getAllByRole("meter");
		expect(bars.map((bar) => bar.getAttribute("aria-label"))).toEqual([
			"Claude Sonnet share of cost",
			"claude-sonnet-4-5 share of cost",
			"claude-sonnet-4 share of cost",
			"claude-opus-4-1 share of cost",
		]);
		expect(bars.map((bar) => bar.getAttribute("value"))).toEqual([
			"62.5",
			"50",
			"12.5",
			"37.5",
		]);
	});

	it("orders families by total cost, even when a single model outranks each version", () => {
		section([
			row("claude-opus-4-1", 3, 10),
			row("claude-sonnet-4-5", 2, 10),
			row("claude-sonnet-4", 2, 10),
		]);
		expect(bodyLabels()).toEqual(["Claude Sonnet", "claude-opus-4-1"]);
	});

	it("expanding a family reveals its versions beneath it with their own figures and labels", () => {
		section(sonnetAndOpus());
		const toggle = familyButton("Claude Sonnet");
		fireEvent.click(toggle);
		expect(toggle.getAttribute("aria-expanded")).toBe("true");
		expect(table().slice(1)).toEqual([
			["Claude Sonnet", "9", "1.5k", "$5.00", "62.5%"],
			["claude-sonnet-4-5", "6", "1.0k", "$4.00", "50.0%"],
			["claude-sonnet-4", "3", "500", "$1.00", "12.5%"],
			["claude-opus-4-1", "10", "20", "$3.00", "37.5%"],
		]);
	});

	it("collapses again on a second click", () => {
		section(sonnetAndOpus());
		const toggle = familyButton("Claude Sonnet");
		fireEvent.click(toggle);
		fireEvent.click(toggle);
		expect(toggle.getAttribute("aria-expanded")).toBe("false");
		expect(rowTexts()).toHaveLength(3);
		expect(shows("claude-sonnet-4")).toBe(false);
	});

	it("keeps a family open when the ranking measure changes", () => {
		section(sonnetAndOpus());
		fireEvent.click(familyButton("Claude Sonnet"));
		rankBy("Responses");
		rankBy("Tokens");
		expect(familyButton("Claude Sonnet").getAttribute("aria-expanded")).toBe(
			"true",
		);
		expect(rowTexts()).toHaveLength(5);
	});

	it("families toggle independently, not like an accordion", () => {
		section([
			row("claude-sonnet-4-5", 3, 10),
			row("claude-sonnet-4", 1, 10),
			row("claude-opus-4-1", 2, 10),
			row("claude-opus-4", 0.5, 10),
		]);
		const sonnet = familyButton("Claude Sonnet");
		const opus = familyButton("Claude Opus");
		fireEvent.click(sonnet);
		expect(opus.getAttribute("aria-expanded")).toBe("false");
		expect(shows("claude-opus-4-1")).toBe(false);
		fireEvent.click(opus);
		expect(sonnet.getAttribute("aria-expanded")).toBe("true");
		expect(opus.getAttribute("aria-expanded")).toBe("true");
		expect(rowTexts()).toHaveLength(7);
		fireEvent.click(sonnet);
		expect(sonnet.getAttribute("aria-expanded")).toBe("false");
		expect(opus.getAttribute("aria-expanded")).toBe("true");
		expect(shows("claude-sonnet-4-5")).toBe(false);
		expect(shows("claude-opus-4-1")).toBe(true);
		expect(shows("claude-opus-4")).toBe(true);
		expect(rowTexts()).toHaveLength(5);
	});

	it("keeps a family expanded by name when the models are re-ranked or change", () => {
		const models = (sonnet: number, opus: number) => [
			row("claude-sonnet-4-5", sonnet, 10),
			row("claude-sonnet-4", sonnet / 2, 10),
			row("claude-opus-4-1", opus, 10),
			row("claude-opus-4", opus / 2, 10),
		];
		const view = section(models(4, 2));
		fireEvent.click(familyButton("Claude Sonnet"));
		view.rerender(
			<ModelTableSection
				days={[]}
				models={models(1, 9)}
				rates={[]}
				pricedTokens={[]}
				labelFor={label}
				windowLabel={WINDOW}
				previous={[]}
				previousDays={5}
				sameTimeOfDay={false}
			/>,
		);
		const labels = bodyLabels();
		expect(labels[0]).toBe("Claude Opus");
		expect(labels[1]).toBe("Claude Sonnet");
		expect(labels).toHaveLength(4);
		expect(familyButton("Claude Sonnet").getAttribute("aria-expanded")).toBe(
			"true",
		);
		expect(familyButton("Claude Opus").getAttribute("aria-expanded")).toBe(
			"false",
		);
	});

	it("the toggle is a real button, so it is reachable and operable from the keyboard", () => {
		section(sonnetAndOpus());
		const toggle = familyButton("Claude Sonnet");
		expect(toggle.tagName).toBe("BUTTON");
		expect(toggle.getAttribute("type")).toBe("button");
		expect(toggle.hasAttribute("disabled")).toBe(false);
		toggle.focus();
		expect(document.activeElement).toBe(toggle);
	});

	it("unrelated non-Claude models are plain rows of their own, never folded together", () => {
		section([row("mystery-a", 2, 7, 0, 4), row("mystery-b", 1, 3, 0, 1)]);
		expect(table().slice(1)).toEqual([
			["mystery-a", "4", "7", "$2.00", "66.7%"],
			["mystery-b", "1", "3", "$1.00", "33.3%"],
		]);
		expect(screen.queryByRole("button", { name: /^mystery-a$/ })).toBeNull();
	});

	it("uses labelFor for the version rows", () => {
		section(
			[row("claude-sonnet-4-5", 3, 10), row("claude-sonnet-4", 1, 10)],
			(key) => `label<${key}>`,
		);
		fireEvent.click(familyButton("Claude Sonnet"));
		expect(shows("label<p/claude-sonnet-4-5>")).toBe(true);
		expect(shows("label<p/claude-sonnet-4>")).toBe(true);
	});

	it("badges a lone model with unpriced tokens, naming how many in its title", () => {
		section([
			row("claude-opus-4-1", 1, 10),
			row("claude-haiku-4-5", 0, 2_000, 2_000),
		]);
		const badge = screen.getByText("no rate");
		expect(badge.getAttribute("title")).toBe(
			"2.0k tokens had no published rate",
		);
		expect(badge.closest("tr")?.textContent).toContain("claude-haiku-4-5");
		expect(screen.getAllByText("no rate")).toHaveLength(1);
	});

	it("flags a collapsed family that holds an unpriced version, and the version once expanded", () => {
		section([
			row("claude-sonnet-4-5", 3, 10),
			row("claude-sonnet-4", 0, 2_000, 2_000),
		]);
		const collapsed = screen.getByText("no rate");
		expect(collapsed.getAttribute("title")).toBe(
			"2.0k tokens had no published rate",
		);
		expect(collapsed.closest("tr")?.textContent).toContain("Claude Sonnet");
		fireEvent.click(familyButton("Claude Sonnet"));
		const rows = within(modelTable()).getAllByRole("row");
		expect(within(rows[1] as HTMLElement).getByText("no rate")).toBeTruthy();
		expect(table()[2]).toEqual([
			"claude-sonnet-4-5",
			"1",
			"10",
			"$3.00",
			"100.0%",
		]);
		expect(within(rows[2] as HTMLElement).queryByText("no rate")).toBeNull();
		expect(table()[3]).toEqual([
			"claude-sonnet-4no rate",
			"1",
			"2.0k",
			"$0.00",
			"0.0%",
		]);
		expect(within(rows[3] as HTMLElement).getByText("no rate")).toBeTruthy();
	});

	it("badges an overridden model, naming the local file, and a collapsed family holding one", () => {
		section([
			row("claude-opus-4-1", 1, 10),
			{ ...row("claude-haiku-4-5", 2, 2_000), overridden: true },
		]);
		const badge = screen.getByText("override");
		expect(badge.getAttribute("title")).toContain("price-overrides.json");
		expect(badge.closest("tr")?.textContent).toContain("claude-haiku-4-5");
		expect(screen.getAllByText("override")).toHaveLength(1);
		cleanup();

		section([
			row("claude-sonnet-4-5", 3, 10),
			{ ...row("claude-sonnet-4", 1, 20), overridden: true },
		]);
		expect(screen.getByText("override").closest("tr")?.textContent).toContain(
			"Claude Sonnet",
		);
		fireEvent.click(familyButton("Claude Sonnet"));
		const rows = within(modelTable()).getAllByRole("row");
		expect(within(rows[1] as HTMLElement).getByText("override")).toBeTruthy();
		expect(within(rows[2] as HTMLElement).queryByText("override")).toBeNull();
		expect(within(rows[3] as HTMLElement).getByText("override")).toBeTruthy();
	});

	it("badges a list-priced model, saying what that means and how far it can be off, and a collapsed family holding one", () => {
		section([
			row("claude-opus-4-1", 1, 10),
			{ ...row("claude-haiku-4-5", 2, 2_000), listPriced: true },
		]);
		const badge = screen.getByText("list price");
		expect(badge.getAttribute("title")).toContain("model maker's list price");
		expect(badge.getAttribute("title")).toContain("10%");
		expect(badge.closest("tr")?.textContent).toContain("claude-haiku-4-5");
		expect(screen.getAllByText("list price")).toHaveLength(1);
		expect(screen.queryByText("override")).toBeNull();
		cleanup();

		section([
			row("claude-sonnet-4-5", 3, 10),
			{ ...row("claude-sonnet-4", 1, 20), listPriced: true },
		]);
		expect(screen.getByText("list price").closest("tr")?.textContent).toContain(
			"Claude Sonnet",
		);
		fireEvent.click(familyButton("Claude Sonnet"));
		const rows = within(modelTable()).getAllByRole("row");
		expect(within(rows[1] as HTMLElement).getByText("list price")).toBeTruthy();
		expect(within(rows[2] as HTMLElement).queryByText("list price")).toBeNull();
		expect(within(rows[3] as HTMLElement).getByText("list price")).toBeTruthy();
	});

	it("badges a model with both unpriced tokens and a list-priced response as 'no rate' and 'list price'", () => {
		section([
			row("claude-opus-4-1", 1, 10),
			{ ...row("claude-haiku-4-5", 1, 2_000, 60), listPriced: true },
		]);
		const noRate = screen.getByText("no rate");
		const listPrice = screen.getByText("list price");
		expect(noRate.getAttribute("title")).toBe(
			"60 tokens had no published rate",
		);
		expect(listPrice.getAttribute("title")).toContain("10%");
		expect(noRate.closest("tr")).toBe(listPrice.closest("tr"));
		expect(noRate.closest("tr")?.textContent).toContain("claude-haiku-4-5");
		expect(screen.queryByText("override")).toBeNull();
	});

	it("shows no list-price badge on a model priced by its own provider's rule or by an override", () => {
		section([
			row("claude-opus-4-1", 1, 10),
			{ ...row("claude-haiku-4-5", 2, 2_000), overridden: true },
		]);
		expect(screen.queryByText("list price")).toBeNull();
		expect(screen.getByText("override")).toBeTruthy();
	});

	it("explains 'list price' in the caption, beside 'no rate' and 'override'", () => {
		section([row("claude-opus-4-1", 1, 10)]);
		const caption = screen.getByText(/Models ranked over the window/);
		expect(caption.textContent).toContain('Models marked "list price"');
		expect(caption.textContent).toContain("model maker's list price");
		expect(caption.textContent).toContain("can differ by 10% or more");
		expect(caption.textContent).toContain('"no rate"');
		expect(caption.textContent).toContain('"override"');
	});

	it("an all-unpriced family shows '-' for cost share and an empty bar, rather than dividing by zero; ranking by tokens gives it a share", () => {
		section([
			row("claude-sonnet-4-5", 0, 5, 5, 2),
			row("claude-sonnet-4", 0, 5, 5, 2),
		]);
		expect(table()[1]?.slice(1)).toEqual(["4", "10", "$0.00", "-"]);
		fireEvent.click(familyButton("Claude Sonnet"));
		expect(table().slice(2)).toEqual([
			["claude-sonnet-4no rate", "2", "5", "$0.00", "-"],
			["claude-sonnet-4-5no rate", "2", "5", "$0.00", "-"],
		]);
		expect(
			screen.getAllByRole("meter").map((bar) => bar.getAttribute("value")),
		).toEqual(["0", "0", "0"]);
		expect(screen.getByRole("table").textContent).not.toContain("NaN");
		rankBy("Tokens");
		expect(table()[1]?.slice(-1)).toEqual(["100.0%"]);
	});

	it("no models -> an empty-state line, no table, no ranking control and no KPIs", () => {
		section([]);
		expect(screen.getByText("No usage recorded in this window.")).toBeTruthy();
		expect(screen.queryByRole("table")).toBeNull();
		expect(screen.queryByRole("group", { name: "Rank by" })).toBeNull();
		expect(
			screen.queryByRole("region", { name: "Responses in By model" }),
		).toBeNull();
	});
});

// Which measure ranks the table is kept in the address (myusage-gow.73), beside the window and the
// source, so a pick of another window (which unmounts the section) or a reload keeps it.
describe("ModelTableSection: the rank kept in the address", () => {
	const at = (search: string) =>
		window.history.replaceState(null, "", `/${search}`);
	const pressedMeasures = () =>
		screen.getAllByRole("button", { pressed: true }).map((b) => b.textContent);
	const twoModels = () => [
		row("claude-opus-4-1", 9, 100, 0, 5),
		row("claude-haiku-4-5", 1, 300, 0, 7),
	];

	it("opens on the measure the address names, and ranks the table by it", () => {
		at("?rank=tokens&dist=tokens");
		section(twoModels());
		expect(pressedMeasures()).toEqual(["Tokens"]);
		expect(sortedColumn()).toEqual([["Tokens", "descending"]]);
		expect(bodyLabels()).toEqual(["claude-haiku-4-5", "claude-opus-4-1"]);
	});

	it("opens on Responses when the address says so", () => {
		at("?rank=responses");
		section(twoModels());
		expect(pressedMeasures()).toEqual(["Responses"]);
		expect(sortedColumn()).toEqual([["Responses", "descending"]]);
	});

	it("a click writes the rank to the address on the same history entry, and every other parameter stays", () => {
		at("?window=7d&source=claude&dist=tokens&keep=1#by-model");
		section(twoModels());
		const entries = window.history.length;
		rankBy("Tokens");
		expect(window.location.search).toBe(
			"?window=7d&source=claude&dist=tokens&keep=1&rank=tokens",
		);
		expect(window.location.hash).toBe("#by-model");
		expect(window.history.length).toBe(entries);
		expect(pressedMeasures()).toEqual(["Tokens"]);
		rankBy("Cost");
		expect(window.location.search).toBe(
			"?window=7d&source=claude&dist=tokens&keep=1",
		);
		expect(window.history.length).toBe(entries);
	});

	it("a default writes no parameter: the bare address stays bare", () => {
		section(twoModels());
		rankBy("Responses");
		expect(window.location.search).toBe("?rank=responses");
		rankBy("Cost");
		expect(window.location.search).toBe("");
	});

	it("a popstate alone moves the pressed toggle and the ranking", () => {
		section(twoModels());
		expect(pressedMeasures()).toEqual(["Cost"]);
		at("?rank=tokens");
		act(() => {
			window.dispatchEvent(new PopStateEvent("popstate"));
		});
		expect(pressedMeasures()).toEqual(["Tokens"]);
		expect(bodyLabels()).toEqual(["claude-haiku-4-5", "claude-opus-4-1"]);
		at("");
		act(() => {
			window.dispatchEvent(new PopStateEvent("popstate"));
		});
		expect(pressedMeasures()).toEqual(["Cost"]);
	});

	it("a value it does not know opens on Cost and leaves the address alone", () => {
		at("?rank=bogus&window=7d");
		const entries = window.history.length;
		section(twoModels());
		expect(pressedMeasures()).toEqual(["Cost"]);
		expect(window.location.search).toBe("?rank=bogus&window=7d");
		expect(window.history.length).toBe(entries);
	});

	it("a section mounted afresh (as the dashboard is at every window pick) opens on the rank chosen", () => {
		const first = section(twoModels());
		rankBy("Responses");
		first.unmount();
		section(twoModels());
		expect(pressedMeasures()).toEqual(["Responses"]);
	});
});

// The "vs previous" column (myusage-gow.40): each model's and each family's change in the measure
// the table is ranked by, against the window of the same length just before. The verdict is the
// KPI tiles' own (lib/trend.ts, lib/modelChange.ts); this is what the table shows of it.
describe("the vs previous column", () => {
	const earlier = (
		model: string,
		notionalCost: number,
		tokens = 0,
		responses = 1,
		provider = "p",
	): PreviousModelTotals => ({
		provider,
		model,
		notionalCost,
		tokens,
		responses,
	});

	/** The sixth cell of each body row, by the row's label. */
	const changes = () =>
		Object.fromEntries(
			allCells()
				.slice(1)
				.map((cells) => [cells[0], cells[5]]),
		);

	/** The badge in the table's row for `name`. */
	const badgeIn = (name: string) => {
		const tr = within(modelTable())
			.getAllByRole("row")
			.find((r) => r.querySelector("td")?.textContent?.startsWith(name));
		return within(tr as HTMLElement).getByRole("img");
	};

	it("heads the column 'vs previous' and names the measure being compared", () => {
		section([row("claude-opus-4-1", 3, 100)]);
		expect(allCells()[0]?.[5]).toBe("vs previous (cost)");
		rankBy("Tokens");
		expect(allCells()[0]?.[5]).toBe("vs previous (tokens)");
		rankBy("Responses");
		expect(allCells()[0]?.[5]).toBe("vs previous (responses)");
	});

	it("for Today heads the column with yesterday by the same time, and names the measure", () => {
		section([row("claude-opus-4-1", 3, 100)], label, [], [], 1, [], [], true);
		expect(allCells()[0]?.[5]).toBe("vs yesterday by the same time (cost)");
		rankBy("Tokens");
		expect(allCells()[0]?.[5]).toBe("vs yesterday by the same time (tokens)");
	});

	it("says up, down, flat and new, each with its arrow and words and a spoken label naming the window", () => {
		section(
			[
				row("claude-opus-4-1", 15, 0),
				row("claude-haiku-4-5", 5, 0),
				row("claude-sonnet-4-5", 10.2, 0),
				row("claude-fable-9", 8, 0),
			],
			label,
			[],
			[
				earlier("claude-opus-4-1", 10),
				earlier("claude-haiku-4-5", 10),
				earlier("claude-sonnet-4-5", 10),
			],
			30,
		);
		expect(changes()).toEqual({
			"claude-opus-4-1": "▲ 50%",
			"claude-haiku-4-5": "▼ 50%",
			"claude-sonnet-4-5": "● flat",
			"claude-fable-9": "● new",
		});
		const spoken = (name: string) => badgeIn(name).getAttribute("aria-label");
		expect(spoken("claude-opus-4-1")).toBe(
			"up 50% versus the previous 30 days",
		);
		expect(spoken("claude-haiku-4-5")).toBe(
			"down 50% versus the previous 30 days",
		);
		expect(spoken("claude-sonnet-4-5")).toBe(
			"flat versus the previous 30 days",
		);
		expect(spoken("claude-fable-9")).toBe(
			"new, nothing before versus the previous 30 days",
		);
	});

	it("for Today speaks the change against yesterday by the same time", () => {
		section(
			[row("claude-opus-4-1", 15, 0), row("claude-haiku-4-5", 5, 0)],
			label,
			[],
			[earlier("claude-opus-4-1", 10), earlier("claude-haiku-4-5", 10)],
			1,
			[],
			[],
			true,
		);
		expect(changes()).toEqual({
			"claude-opus-4-1": "▲ 50%",
			"claude-haiku-4-5": "▼ 50%",
		});
		expect(badgeIn("claude-opus-4-1").getAttribute("aria-label")).toBe(
			"up 50% versus yesterday by the same time",
		);
		expect(badgeIn("claude-haiku-4-5").getAttribute("aria-label")).toBe(
			"down 50% versus yesterday by the same time",
		);
	});

	it("flags a rise in cost with the warning colour and a fall as good news, the words carrying it too", () => {
		section(
			[row("claude-opus-4-1", 15, 0), row("claude-haiku-4-5", 5, 0)],
			label,
			[],
			[earlier("claude-opus-4-1", 10), earlier("claude-haiku-4-5", 10)],
		);
		expect(badgeIn("claude-opus-4-1").style.color).toBe("var(--color-warning)");
		expect(badgeIn("claude-opus-4-1").style.fontWeight).toBe("700");
		expect(badgeIn("claude-haiku-4-5").style.color).toBe(
			"var(--color-success)",
		);
		expect(badgeIn("claude-haiku-4-5").textContent).toContain("▼");
	});

	it("shows nothing but a dash where the measure was nothing in both windows", () => {
		// A model that cost $0 in both windows has no cost change to tell, though it ran.
		section(
			[row("claude-mystery-1", 0, 10, 0, 10), row("claude-paid-1", 2, 0)],
			label,
			[],
			[earlier("claude-mystery-1", 0, 4), earlier("claude-paid-1", 2)],
		);
		expect(changes()["claude-mystery-1"]).toBe("-");
		expect(within(modelTable()).getAllByRole("img")).toHaveLength(1);
	});

	it("calls a cost under a cent from nothing flat, as the Notional Cost tile does", () => {
		section([row("claude-trace-1", 0.004, 5)]);
		expect(changes()["claude-trace-1"]).toBe("● flat");
	});

	it("a family row compares the sum of its versions in both windows, and each version compares itself", () => {
		// Now: 4-5 is $4 and 4 is $1, $5 together. Before: $2 and $2, and a version the window no
		// longer lists ($1) - $5 in all. So the family is flat while its versions move opposite ways.
		section(
			[
				row("claude-sonnet-4-5", 4, 0),
				row("claude-sonnet-4", 1, 0),
				row("claude-opus-4-1", 3, 0),
			],
			label,
			[],
			[
				earlier("claude-sonnet-4-5", 2),
				earlier("claude-sonnet-4", 2),
				earlier("claude-sonnet-3-7", 1),
				earlier("claude-opus-4-1", 6),
			],
		);
		expect(changes()).toEqual({
			"Claude Sonnet": "● flat",
			"claude-opus-4-1": "▼ 50%",
		});
		fireEvent.click(familyButton("Claude Sonnet"));
		expect(changes()).toEqual({
			"Claude Sonnet": "● flat",
			"claude-sonnet-4-5": "▲ 100%",
			"claude-sonnet-4": "▼ 50%",
			"claude-opus-4-1": "▼ 50%",
		});
	});

	it("a family absent from the previous window reads new, and so does each of its versions", () => {
		section(
			[row("claude-sonnet-4-5", 4, 0), row("claude-sonnet-4", 1, 0)],
			label,
			[],
			[earlier("claude-opus-4-1", 9)],
		);
		expect(changes()).toEqual({ "Claude Sonnet": "● new" });
		fireEvent.click(familyButton("Claude Sonnet"));
		expect(changes()).toMatchObject({
			"claude-sonnet-4-5": "● new",
			"claude-sonnet-4": "● new",
		});
	});

	it("a family with one version in the window is that model's plain row, compared by the model alone", () => {
		// Before, the family also had claude-sonnet-4 ($10): the family would read down 67% ($5
		// against $15). The row is the model's own, so it reads flat against its own $5.
		section(
			[row("claude-sonnet-4-5", 5, 0)],
			label,
			[],
			[earlier("claude-sonnet-4-5", 5), earlier("claude-sonnet-4", 10)],
		);
		expect(changes()).toEqual({ "claude-sonnet-4-5": "● flat" });
	});

	it("keeps one model under two providers apart", () => {
		const model = "claude-sonnet-4-5";
		const models = [
			{ ...row(model, 10, 0), key: `a/${model}`, provider: "a" },
			{ ...row(model, 10, 0), key: `b/${model}`, provider: "b" },
		];
		section(
			models,
			(key) => key,
			[],
			[earlier(model, 5, 0, 1, "a"), earlier(model, 20, 0, 1, "b")],
		);
		// Together $20 against $25; apart, a doubled and b halved.
		expect(changes()).toEqual({ "Claude Sonnet": "▼ 20%" });
		fireEvent.click(familyButton("Claude Sonnet"));
		expect(changes()).toMatchObject({
			[`a/${model}`]: "▲ 100%",
			[`b/${model}`]: "▼ 50%",
		});
	});

	it("switching Rank by changes the measure compared: cost up, tokens down, responses flat", () => {
		section(
			[row("claude-opus-4-1", 15, 500, 0, 10)],
			label,
			[],
			[earlier("claude-opus-4-1", 10, 1_000, 10)],
		);
		expect(changes()["claude-opus-4-1"]).toBe("▲ 50%");
		rankBy("Tokens");
		expect(changes()["claude-opus-4-1"]).toBe("▼ 50%");
		// Tokens are not the thing flagged, so a fall is not good news and a rise would not alert.
		expect(badgeIn("claude-opus-4-1").style.color).toBe(
			"var(--color-text-muted)",
		);
		rankBy("Responses");
		expect(changes()["claude-opus-4-1"]).toBe("● flat");
		rankBy("Cost");
		expect(changes()["claude-opus-4-1"]).toBe("▲ 50%");
	});

	it("would fail if faked: the same current window against different previous figures reads differently on the same row", () => {
		const models = [row("claude-opus-4-1", 15, 0)];
		const first = section(models, label, [], [earlier("claude-opus-4-1", 10)]);
		expect(changes()["claude-opus-4-1"]).toBe("▲ 50%");
		first.unmount();
		section(models, label, [], [earlier("claude-opus-4-1", 30)]);
		expect(changes()["claude-opus-4-1"]).toBe("▼ 50%");
		cleanup();
		section(models, label, [], []);
		expect(changes()["claude-opus-4-1"]).toBe("● new");
	});

	it("has no accessibility violations with every kind of change showing", async () => {
		const { container } = section(
			[
				row("claude-sonnet-4-5", 4, 100),
				row("claude-sonnet-4", 1, 50),
				row("claude-haiku-4-5", 1, 0),
				row("claude-opus-4-1", 2, 0),
				row("claude-fable-9", 8, 0),
				row("claude-mystery-1", 0, 10, 0, 10),
			],
			label,
			[],
			[
				earlier("claude-sonnet-4-5", 1),
				earlier("claude-sonnet-4", 1),
				earlier("claude-haiku-4-5", 5),
				earlier("claude-opus-4-1", 2),
				earlier("claude-mystery-1", 0, 4),
			],
		);
		fireEvent.click(familyButton("Claude Sonnet"));
		await expectNoAxeViolations(container);
	});
});

describe("ModelTableSection: the list-price badge", () => {
	it("leaves axe nothing to report with the badge on show, on a row and in a family", async () => {
		const { container } = section([
			{ ...row("claude-sonnet-4-5", 3, 1_000), listPriced: true },
			{ ...row("claude-sonnet-4", 1, 500), listPriced: true },
			{ ...row("gpt-5", 2, 700), listPriced: true },
		]);
		expect(screen.getAllByText("list price").length).toBeGreaterThan(0);
		fireEvent.click(familyButton("Claude Sonnet"));
		await expectNoAxeViolations(container);
	});
});

/** The By Model table with a button that opens a day's drawer beside it, as the page has both. */
function TableAndDay() {
	const [day, setDay] = useState<DayBucket | null>(null);
	return (
		<>
			<ModelTableSection
				days={FIVE_DAYS}
				models={rankModels(FIVE_DAYS)}
				rates={[]}
				pricedTokens={[]}
				labelFor={modelLabeler(FIVE_DAYS)}
				windowLabel="Last 5 days"
				previous={[]}
				previousDays={5}
				sameTimeOfDay={false}
			/>
			<button type="button" onClick={() => setDay(FIVE_DAYS[2] as DayBucket)}>
				Open day
			</button>
			{day && (
				<DayDetail
					previousDay={null}
					nextDay={null}
					onStep={() => {}}
					day={day}
					labelFor={modelLabeler(FIVE_DAYS)}
					loadResponses={neverLoadDay}
					onClose={() => setDay(null)}
				/>
			)}
		</>
	);
}

// The model drawer (myusage-gow.39), opened from a button on each model and family row. The
// window is the five days in lib/modelSeries.fixtures.ts: opus $7.00, haiku $6.50 and the two
// Sonnet versions $3.75 together, ranked in that order on cost, each with a daily pattern of its
// own. The drawer's own content (chart, table, marks) is tested in ModelDetail.test.tsx.
const DRAWER_RATES: RateCard[] = ["claude-opus-4-1", "claude-haiku-4-5"].map(
	(model, i) => ({
		provider: "p",
		model,
		rates: {
			input: 10 + i,
			output: 50 + i,
			cacheRead: null,
			cacheWrite: null,
			reasoning: null,
		},
		tableKey: model,
		listPrice: false,
		overridden: false,
	}),
);

describe("the model drawer", () => {
	const OPUS = "claude-opus-4-1";
	const HAIKU = "claude-haiku-4-5";
	const FAMILY = "Claude Sonnet";

	const days = FIVE_DAYS;
	const drawerSection = (window: DayBucket[] = days) =>
		render(
			<ModelTableSection
				days={window}
				models={rankModels(window)}
				rates={DRAWER_RATES}
				pricedTokens={[]}
				labelFor={modelLabeler(window)}
				windowLabel="Last 5 days"
				previous={[]}
				previousDays={5}
				sameTimeOfDay={false}
			/>,
		);

	const detailsName = (name: string) => `${name}, show model details`;
	const detailsButton = (name: string) =>
		screen.getByRole("button", { name: detailsName(name) });
	const openModel = (name: string) => {
		const button = detailsButton(name);
		button.focus();
		fireEvent.click(button);
		return button;
	};
	const dialogs = () =>
		screen.queryAllByRole("dialog").map((d) => d.getAttribute("aria-label"));
	const drawer = () => screen.getByRole("dialog");
	const stat = (term: string) =>
		[...drawer().querySelectorAll("dt")].find((dt) => dt.textContent === term)
			?.nextElementSibling?.textContent;
	/** The table row whose first cell is `name`: [Model, Responses, Tokens, Notional cost, Share]. */
	const rowFor = (name: string) =>
		table()
			.slice(1)
			.find((cells) => cells[0] === name) as string[];
	const drawerMeasure = (name: "Cost" | "Tokens") =>
		fireEvent.click(
			within(
				within(drawer()).getByRole("group", { name: "Measure" }),
			).getByRole("button", { name }),
		);
	const dataTable = async (name: string) => {
		const summary = within(drawer()).getByText(name);
		const details = summary.closest("details") as HTMLDetailsElement;
		if (!details.open) fireEvent.click(summary);
		await waitFor(() => expect(details.querySelector("table")).not.toBeNull());
		return [...details.querySelectorAll("tbody tr")].map((r) =>
			[...r.querySelectorAll("th, td")].map((c) => c.textContent ?? ""),
		);
	};

	it("opens each model's drawer with that model's rates (myusage-gow.51)", () => {
		drawerSection();
		const inputRate = () =>
			[...drawer().querySelectorAll("tbody tr")]
				.map((tr) =>
					[...tr.querySelectorAll("th, td")].map((c) => c.textContent),
				)
				.find((cells) => cells[0] === "Input")?.[1];
		openModel(OPUS);
		expect(inputRate()).toBe("$10.00");
		fireEvent.click(within(drawer()).getByRole("button", { name: "Close" }));
		openModel(HAIKU);
		expect(inputRate()).toBe("$11.00");
	});

	it("shows no drawer until a model is opened", () => {
		drawerSection();
		expect(dialogs()).toEqual([]);
		expect(document.body.style.paddingRight).toBe("");
	});

	it("gives each model row and each family row a button whose accessible name starts with the row's visible label", () => {
		drawerSection();
		const rows = within(modelTable()).getAllByRole("row").slice(1);
		expect(bodyLabels()).toEqual([OPUS, HAIKU, FAMILY]);
		for (const row of rows) {
			const visible = row.querySelector("td")?.textContent as string;
			// getByRole matches the computed accessible name, which is all the button has.
			const button = within(row).getByRole("button", {
				name: (name) =>
					name.startsWith(visible) && name.endsWith(", show model details"),
			});
			expect(button.textContent).toBe("");
		}
	});

	it("gives each version of an expanded family its own button, named by the version's label", () => {
		drawerSection();
		fireEvent.click(familyButton(FAMILY));
		// Ranked by cost, so Sonnet 4 ($2.25) is above Sonnet 4.5 ($1.50).
		expect(bodyLabels()).toEqual([
			OPUS,
			HAIKU,
			FAMILY,
			"claude-sonnet-4",
			"claude-sonnet-4-5",
		]);
		expect(detailsButton("claude-sonnet-4-5")).toBeTruthy();
		expect(detailsButton("claude-sonnet-4")).toBeTruthy();
		expect(detailsButton(FAMILY)).toBeTruthy();
	});

	it("opens a model beside the table, with its button marked as the open one", () => {
		drawerSection();
		const expanded = () =>
			screen
				.getAllByRole("button", { name: /, show model details$/ })
				.map((b) => b.getAttribute("aria-expanded"));
		expect(expanded()).toEqual(["false", "false", "false"]);
		openModel(HAIKU);
		expect(dialogs()).toEqual([`Model ${HAIKU}`]);
		expect(expanded()).toEqual(["false", "true", "false"]);
		expect(detailsButton(HAIKU).getAttribute("aria-haspopup")).toBe("dialog");
	});

	it("the drawer's totals are the row's: responses, tokens, cost and share, for a model, a family and a version", () => {
		drawerSection();
		fireEvent.click(familyButton(FAMILY));
		for (const name of [
			OPUS,
			HAIKU,
			FAMILY,
			"claude-sonnet-4-5",
			"claude-sonnet-4",
		]) {
			const [, responses, tokens, cost, share] = rowFor(name) as string[];
			openModel(name);
			expect(drawer().getAttribute("aria-label")).toBe(`Model ${name}`);
			expect(stat("Responses")).toBe(responses);
			expect(stat("Tokens")).toBe(tokens);
			expect(stat("Cost")).toBe(cost);
			expect(
				within(drawer()).getByRole("heading", { level: 3 }).textContent,
			).toBe(`${name} - ${cost}, ${tokens} tokens, ${responses} responses`);
			// The table ranks by cost to begin with, so its share is the share of cost.
			expect(stat("Share of window")).toBe(share);
			fireEvent.keyDown(document, { key: "Escape" });
		}
		// Written out, so a row and a drawer that were wrong alike would still fail.
		expect(rowFor(OPUS)).toEqual([OPUS, "4", "700", "$7.00", "40.6%"]);
		expect(rowFor(FAMILY)).toEqual([FAMILY, "5", "320", "$3.75", "21.7%"]);
	});

	it("the Tokens toggle switches the drawer's chart and its table to tokens, and leaves the table's ranking alone", async () => {
		drawerSection();
		openModel(HAIKU);
		expect(
			within(drawer())
				.getByRole("img", { name: /^Daily (Cost|Tokens) of / })
				.getAttribute("aria-label"),
		).toMatch(/^Daily Cost of claude-haiku-4-5, 5 days/);
		expect(await dataTable("Daily Cost data table")).toEqual([
			["2026-08-30", "$0.25"],
			["2026-08-31", "$3.00"],
			["2026-09-01", "$0.00"],
			["2026-09-02", "$3.00"],
			["2026-09-03", "$0.25"],
		]);
		drawerMeasure("Tokens");
		expect(
			within(drawer())
				.getByRole("img", { name: /^Daily (Cost|Tokens) of / })
				.getAttribute("aria-label"),
		).toMatch(/^Daily Tokens of claude-haiku-4-5, 5 days/);
		expect(await dataTable("Daily Tokens data table")).toEqual([
			["2026-08-30", "25"],
			["2026-08-31", "300"],
			["2026-09-01", "0"],
			["2026-09-02", "500"],
			["2026-09-03", "25"],
		]);
		// The "Tokens" in the drawer is not the table's "Rank by Tokens".
		expect(sortedColumn()).toEqual([["Notional cost", "descending"]]);
		expect(bodyLabels()).toEqual([OPUS, HAIKU, FAMILY]);
	});

	it("would fail if faked: each model's drawer table is that model's own days, adding up to its row", async () => {
		drawerSection();
		const sumOf = (rows: string[][]) =>
			rows.reduce((n, r) => n + Number((r[1] as string).replace("$", "")), 0);
		openModel(OPUS);
		const opus = await dataTable("Daily Cost data table");
		openModel(HAIKU);
		expect(dialogs()).toEqual([`Model ${HAIKU}`]);
		const haiku = await dataTable("Daily Cost data table");
		expect(opus.map((r) => r[1])).toEqual([
			"$1.00",
			"$0.00",
			"$4.00",
			"$0.00",
			"$2.00",
		]);
		expect(haiku.map((r) => r[1])).toEqual([
			"$0.25",
			"$3.00",
			"$0.00",
			"$3.00",
			"$0.25",
		]);
		expect(`$${sumOf(opus).toFixed(2)}`).toBe(rowFor(OPUS)[3]);
		expect(`$${sumOf(haiku).toFixed(2)}`).toBe(rowFor(HAIKU)[3]);
	});

	it("opening the family toggle expands the family and opens no drawer", () => {
		drawerSection();
		fireEvent.click(familyButton(FAMILY));
		expect(dialogs()).toEqual([]);
		expect(bodyLabels()).toContain("claude-sonnet-4");
	});

	it("carries each model's own marks over to its drawer: 'no rate' alone, 'override' alone, or neither", () => {
		// On the last day Opus is priced from an override and Haiku has tokens no rate covered;
		// Sonnet has neither.
		const lastDay = FIVE_DAYS[4] as DayBucket;
		const marked = (model: string, over: Partial<ModelTotals>) => {
			const key = `p\u0000${model}`;
			return { [key]: { ...(lastDay.byModel[key] as ModelTotals), ...over } };
		};
		const withOverride = [
			...FIVE_DAYS.slice(0, 4),
			{
				...lastDay,
				byModel: {
					...lastDay.byModel,
					...marked(OPUS, { overridden: true }),
					...marked(HAIKU, { unpricedTokens: 25 }),
				},
			},
		];
		drawerSection(withOverride);
		const marks = () => ({
			noRate: within(drawer()).queryByText("no rate")?.getAttribute("title"),
			override: within(drawer()).queryByText("override") !== null,
		});
		openModel(HAIKU);
		expect(marks()).toEqual({
			noRate: "25 tokens had no published rate",
			override: false,
		});
		fireEvent.keyDown(document, { key: "Escape" });
		openModel(OPUS);
		expect(marks()).toEqual({ noRate: undefined, override: true });
		fireEvent.keyDown(document, { key: "Escape" });
		openModel(FAMILY);
		expect(marks()).toEqual({ noRate: undefined, override: false });
	});

	it("carries 'list price' to the drawer of a model with a list-priced response, and of its family, and to no other", () => {
		const first = FIVE_DAYS[0] as DayBucket;
		const key = "p\u0000claude-sonnet-4-5";
		const withListPrice: DayBucket[] = [
			{
				...first,
				byModel: {
					...first.byModel,
					[key]: { ...(first.byModel[key] as ModelTotals), listPriced: true },
				},
			},
			...FIVE_DAYS.slice(1),
		];
		drawerSection(withListPrice);
		const badge = () => within(drawer()).queryByText("list price");
		openModel(OPUS);
		expect(badge()).toBeNull();
		fireEvent.keyDown(document, { key: "Escape" });
		openModel(FAMILY);
		expect(badge()).not.toBeNull();
		expect(badge()?.getAttribute("title")).toContain("10%");
		expect(within(drawer()).queryByText("override")).toBeNull();
	});

	it("Escape closes the drawer and focus returns to the button that opened it", () => {
		drawerSection();
		const opener = openModel(OPUS);
		expect(document.activeElement).toBe(
			within(drawer()).getByRole("button", { name: "Close" }),
		);
		fireEvent.keyDown(document, { key: "Escape" });
		expect(dialogs()).toEqual([]);
		expect(document.activeElement).toBe(opener);
		expect(opener.getAttribute("aria-expanded")).toBe("false");
		expect(document.body.style.paddingRight).toBe("");
	});

	it("returns focus to the button even when the click left focus on the page, as a click on a button does in Safari", () => {
		drawerSection();
		const opener = detailsButton(OPUS);
		expect(document.activeElement).toBe(document.body);
		fireEvent.click(opener);
		expect(dialogs()).toEqual([`Model ${OPUS}`]);
		fireEvent.keyDown(document, { key: "Escape" });
		expect(dialogs()).toEqual([]);
		expect(document.activeElement).toBe(opener);
	});

	it("pressing Tokens in the 'Rank by' group re-ranks the table and leaves the open drawer on Cost", () => {
		drawerSection();
		openModel(OPUS);
		fireEvent.click(
			within(screen.getByRole("group", { name: "Rank by" })).getByRole(
				"button",
				{ name: "Tokens" },
			),
		);
		expect(sortedColumn()).toEqual([["Tokens", "descending"]]);
		expect(dialogs()).toEqual([`Model ${OPUS}`]);
		expect(stat("Cost")).toBe("$7.00");
		expect(
			within(within(drawer()).getByRole("group", { name: "Measure" }))
				.getByRole("button", { name: "Cost" })
				.getAttribute("aria-pressed"),
		).toBe("true");
	});

	it("closes the drawer of a model the window no longer holds, and does not bring it back when it returns", () => {
		const view = drawerSection();
		openModel(OPUS);
		const withoutOpus = days.map((day) => ({
			...day,
			byModel: Object.fromEntries(
				Object.entries(day.byModel).filter(
					([, totals]) => totals.model !== OPUS,
				),
			),
		}));
		const show = (window: DayBucket[]) =>
			view.rerender(
				<ModelTableSection
					days={window}
					models={rankModels(window)}
					rates={DRAWER_RATES}
					pricedTokens={[]}
					labelFor={modelLabeler(window)}
					windowLabel="Last 5 days"
					previous={[]}
					previousDays={5}
					sameTimeOfDay={false}
				/>,
			);
		show(withoutOpus);
		expect(dialogs()).toEqual([]);
		expect(document.body.style.paddingRight).toBe("");
		show(days);
		expect(dialogs()).toEqual([]);
	});

	it("the Close button closes it too, and focus returns to the family row's button", () => {
		drawerSection();
		const opener = openModel(FAMILY);
		fireEvent.click(within(drawer()).getByRole("button", { name: "Close" }));
		expect(dialogs()).toEqual([]);
		expect(document.activeElement).toBe(opener);
	});

	it("returns focus to the button under StrictMode, which runs each effect twice", () => {
		render(
			<StrictMode>
				<ModelTableSection
					days={days}
					models={rankModels(days)}
					rates={DRAWER_RATES}
					pricedTokens={[]}
					labelFor={modelLabeler(days)}
					windowLabel="Last 5 days"
					previous={[]}
					previousDays={5}
					sameTimeOfDay={false}
				/>
			</StrictMode>,
		);
		const opener = openModel(OPUS);
		fireEvent.keyDown(document, { key: "Escape" });
		expect(dialogs()).toEqual([]);
		expect(document.activeElement).toBe(opener);
	});

	it("opening another model swaps the content, and the same model's button again closes it", () => {
		drawerSection();
		openModel(OPUS);
		expect(stat("Cost")).toBe("$7.00");
		openModel(HAIKU);
		expect(dialogs()).toEqual([`Model ${HAIKU}`]);
		expect(stat("Cost")).toBe("$6.50");
		openModel(FAMILY);
		expect(dialogs()).toEqual([`Model ${FAMILY}`]);
		expect(stat("Cost")).toBe("$3.75");
		openModel(FAMILY);
		expect(dialogs()).toEqual([]);
	});

	it("swapping to another model starts it on Cost with focus on its Close, and Escape returns focus to its own button, whether or not the click focused it", () => {
		drawerSection();
		const first = openModel(OPUS);
		drawerMeasure("Tokens");
		const pressed = (name: "Cost" | "Tokens") =>
			within(within(drawer()).getByRole("group", { name: "Measure" }))
				.getByRole("button", { name })
				.getAttribute("aria-pressed");
		expect(pressed("Tokens")).toBe("true");
		// A click that leaves focus where it was, as Safari's does on a button.
		const second = detailsButton(HAIKU);
		fireEvent.click(second);
		expect(dialogs()).toEqual([`Model ${HAIKU}`]);
		expect(pressed("Cost")).toBe("true");
		expect(pressed("Tokens")).toBe("false");
		expect(document.activeElement).toBe(
			within(drawer()).getByRole("button", { name: "Close" }),
		);
		fireEvent.keyDown(document, { key: "Escape" });
		expect(dialogs()).toEqual([]);
		expect(document.activeElement).toBe(second);
		expect(document.activeElement).not.toBe(first);
	});

	describe("one drawer at a time, with a day's", () => {
		it("opening a day closes the model drawer", () => {
			render(<TableAndDay />);
			const opener = openModel(OPUS);
			expect(dialogs()).toEqual([`Model ${OPUS}`]);
			fireEvent.click(screen.getByRole("button", { name: "Open day" }));
			expect(dialogs()).toEqual(["Usage on 2026-09-01"]);
			expect(opener.getAttribute("aria-expanded")).toBe("false");
			expect(document.body.style.paddingRight).not.toBe("");
		});

		it("opening a model closes the day's drawer", () => {
			render(<TableAndDay />);
			fireEvent.click(screen.getByRole("button", { name: "Open day" }));
			expect(dialogs()).toEqual(["Usage on 2026-09-01"]);
			openModel(HAIKU);
			expect(dialogs()).toEqual([`Model ${HAIKU}`]);
			expect(document.body.style.paddingRight).not.toBe("");
		});
	});
});

// Find a model (myusage-gow.57): a search field in the drawer's heading area that lists the
// window's models and families, and swaps the drawer to the one pressed. The window is the five
// days in lib/modelSeries.fixtures.ts: opus $7.00 (700 tokens), haiku $6.50 (850), and the two
// Sonnet versions $3.75 together (320), ranked in that order on cost.
describe("the model drawer's Find a model search", () => {
	const OPUS = "claude-opus-4-1";
	const HAIKU = "claude-haiku-4-5";
	const FAMILY = "Claude Sonnet";
	const SONNET_4_5 = "claude-sonnet-4-5";
	const SONNET_4 = "claude-sonnet-4";

	const sectionOf = (window: DayBucket[]) =>
		render(
			<ModelTableSection
				days={window}
				models={rankModels(window)}
				rates={DRAWER_RATES}
				pricedTokens={[]}
				labelFor={modelLabeler(window)}
				windowLabel="Last 5 days"
				previous={[]}
				previousDays={5}
				sameTimeOfDay={false}
			/>,
		);
	const drawer = () => screen.getByRole("dialog");
	const dialogs = () =>
		screen.queryAllByRole("dialog").map((d) => d.getAttribute("aria-label"));
	const detailsButton = (name: string) =>
		screen.getByRole("button", { name: `${name}, show model details` });
	const openModel = (name: string) => {
		const button = detailsButton(name);
		button.focus();
		fireEvent.click(button);
		return button;
	};
	const stat = (term: string) =>
		[...drawer().querySelectorAll("dt")].find((dt) => dt.textContent === term)
			?.nextElementSibling?.textContent;
	const field = () =>
		within(drawer()).getByLabelText("Find a model") as HTMLInputElement;
	const type = (text: string) => {
		field().focus();
		fireEvent.change(field(), { target: { value: text } });
	};
	const list = () =>
		within(drawer()).queryByRole("list", { name: "Matching models" });
	const matches = () =>
		list()
			? within(list() as HTMLElement)
					.getAllByRole("button")
					.map((button) => {
						expect(button).toBeInstanceOf(HTMLButtonElement);
						return button.textContent;
					})
			: [];
	const match = (name: string) =>
		within(list() as HTMLElement).getByRole("button", { name });
	const press = (name: string) => fireEvent.click(match(name));
	const closeButton = () =>
		within(drawer()).getByRole("button", { name: "Close" });
	const heading = () =>
		within(drawer()).getByRole("heading", { level: 3 }).textContent;
	const rowFor = (name: string) =>
		table()
			.slice(1)
			.find((cells) => cells[0] === name) as string[];
	const dataRows = async (name: string) => {
		const summary = within(drawer()).getByText(name);
		const details = summary.closest("details") as HTMLDetailsElement;
		if (!details.open) fireEvent.click(summary);
		await waitFor(() => expect(details.querySelector("table")).not.toBeNull());
		return [...details.querySelectorAll("tbody tr")].map((r) =>
			[...r.querySelectorAll("th, td")].map((c) => c.textContent ?? ""),
		);
	};

	it("lists the matches in the table's order, a family ahead of its versions, though the family is collapsed", () => {
		sectionOf(FIVE_DAYS);
		openModel(OPUS);
		type("claude");
		expect(matches()).toEqual([OPUS, HAIKU, FAMILY, SONNET_4, SONNET_4_5]);
		expect(bodyLabels()).toEqual([OPUS, HAIKU, FAMILY]);
	});

	it.each([
		// Tokens: haiku 850, opus 700, Sonnet 320 (versions 170 and 150).
		["Tokens", [HAIKU, OPUS, FAMILY, SONNET_4, SONNET_4_5]],
		// Responses: haiku 6, Sonnet 5 (versions 3 and 2), opus 4.
		["Responses", [HAIKU, FAMILY, SONNET_4, SONNET_4_5, OPUS]],
	])(
		"follows the table's current order when it is ranked by %s",
		(measure, order) => {
			sectionOf(FIVE_DAYS);
			openModel(OPUS);
			type("claude");
			fireEvent.click(
				within(screen.getByRole("group", { name: "Rank by" })).getByRole(
					"button",
					{ name: measure },
				),
			);
			expect(matches()).toEqual(order);
			expect(bodyLabels()).toEqual(
				order.filter((label) => label !== SONNET_4 && label !== SONNET_4_5),
			);
		},
	);

	it("reads nothing for text that is only separators", () => {
		sectionOf(FIVE_DAYS);
		openModel(OPUS);
		type(" - . ");
		expect(list()).toBeNull();
		expect(within(drawer()).queryByText("No model matches")).toBeNull();
	});

	it("pressing a model shows it in the drawer: its heading and figures are its table row's, its chart and its data table its own days", async () => {
		sectionOf(FIVE_DAYS);
		openModel(OPUS);
		type("haiku");
		press(HAIKU);
		const [, responses, tokens, cost, share] = rowFor(HAIKU) as string[];
		expect(dialogs()).toEqual([`Model ${HAIKU}`]);
		expect(heading()).toBe(
			`${HAIKU} - ${cost}, ${tokens} tokens, ${responses} responses`,
		);
		expect(stat("Cost")).toBe(cost);
		expect(stat("Tokens")).toBe(tokens);
		expect(stat("Responses")).toBe(responses);
		expect(stat("Share of window")).toBe(share);
		expect(
			within(drawer())
				.getByRole("img", { name: /^Daily Cost of / })
				.getAttribute("aria-label"),
		).toMatch(/^Daily Cost of claude-haiku-4-5/);
		expect((await dataRows("Daily Cost data table"))[0]).toEqual([
			"2026-08-30",
			"$0.25",
		]);
		// Written out, so a row and a drawer that were wrong alike would still fail.
		expect([cost, tokens, responses]).toEqual(["$6.50", "850", "6"]);
	});

	it("starts the model it switches to on Cost, as opening it from the table does", () => {
		sectionOf(FIVE_DAYS);
		openModel(OPUS);
		fireEvent.click(
			within(
				within(drawer()).getByRole("group", { name: "Measure" }),
			).getByRole("button", { name: "Tokens" }),
		);
		type("haiku");
		press(HAIKU);
		expect(
			within(within(drawer()).getByRole("group", { name: "Measure" }))
				.getByRole("button", { name: "Cost" })
				.getAttribute("aria-pressed"),
		).toBe("true");
	});

	it("marks the model now shown as the open one in the table, and not the one before", () => {
		sectionOf(FIVE_DAYS);
		openModel(OPUS);
		type("haiku");
		press(HAIKU);
		expect(detailsButton(HAIKU).getAttribute("aria-expanded")).toBe("true");
		expect(detailsButton(OPUS).getAttribute("aria-expanded")).toBe("false");
	});

	it("pressing a family opens it, its versions summed and listed", () => {
		sectionOf(FIVE_DAYS);
		openModel(OPUS);
		type("sonnet");
		press(FAMILY);
		const [, responses, tokens, cost] = rowFor(FAMILY) as string[];
		expect(dialogs()).toEqual([`Model ${FAMILY}`]);
		expect(heading()).toBe(
			`${FAMILY} - ${cost}, ${tokens} tokens, ${responses} responses`,
		);
		expect(
			within(within(drawer()).getByRole("list", { name: "Versions" }))
				.getAllByRole("listitem")
				.map((item) => item.textContent),
		).toEqual([
			expect.stringContaining(SONNET_4),
			expect.stringContaining(SONNET_4_5),
		]);
		expect([cost, tokens, responses]).toEqual(["$3.75", "320", "5"]);
	});

	it("pressing a version of a collapsed family opens that version, and leaves the family collapsed", () => {
		sectionOf(FIVE_DAYS);
		openModel(OPUS);
		type("sonnet 4 5");
		expect(matches()).toEqual([SONNET_4_5]);
		press(SONNET_4_5);
		expect(dialogs()).toEqual([`Model ${SONNET_4_5}`]);
		expect(stat("Cost")).toBe("$1.50");
		expect(stat("Tokens")).toBe("150");
		expect(bodyLabels()).toEqual([OPUS, HAIKU, FAMILY]);
	});

	it("finds a non-Claude model by its own name, and nothing answers to Other", () => {
		const window = [
			bucket("2026-09-01", [
				totals("claude-opus-4-1", [3, 30, 1]),
				totals("gpt-5.1", [2, 20, 2]),
				totals("qwen-3", [1, 10, 4]),
			]),
		];
		sectionOf(window);
		openModel("claude-opus-4-1");
		type("other");
		expect(matches()).toEqual([]);
		type("qwen");
		expect(matches()).toEqual(["qwen-3"]);
		press("qwen-3");
		expect(dialogs()).toEqual(["Model qwen-3"]);
		expect(stat("Cost")).toBe("$1.00");
		expect(stat("Responses")).toBe("4");
	});

	it.each([
		["Enter", "Enter" as const],
		["Space", " " as const],
	])("%s presses a match", (_name, key) => {
		sectionOf(FIVE_DAYS);
		openModel(OPUS);
		type("haiku");
		pressMatchKey(match(HAIKU), key);
		expect(dialogs()).toEqual([`Model ${HAIKU}`]);
		expect(stat("Cost")).toBe("$6.50");
	});

	it("pressing the match for the model that is open keeps it open, and clears the field", () => {
		sectionOf(FIVE_DAYS);
		openModel(OPUS);
		type("opus");
		press(OPUS);
		expect(dialogs()).toEqual([`Model ${OPUS}`]);
		expect(stat("Cost")).toBe("$7.00");
		expect(field().value).toBe("");
		expect(detailsButton(OPUS).getAttribute("aria-expanded")).toBe("true");
	});

	it("leaves focus in the field when the match pressed is the model that is open", () => {
		sectionOf(FIVE_DAYS);
		openModel(OPUS);
		type("opus");
		const button = match(OPUS);
		button.focus();
		fireEvent.click(button);
		expect(button.isConnected).toBe(false);
		expect(document.activeElement).toBe(field());
	});

	it("can switch again and again, each time to the model pressed", () => {
		sectionOf(FIVE_DAYS);
		openModel(OPUS);
		type("haiku");
		press(HAIKU);
		expect(stat("Cost")).toBe("$6.50");
		type("sonnet 4 5");
		press(SONNET_4_5);
		expect(stat("Cost")).toBe("$1.50");
		type("opus");
		press(OPUS);
		expect(stat("Cost")).toBe("$7.00");
		expect(dialogs()).toEqual([`Model ${OPUS}`]);
	});

	describe("would fail if faked: the window has claude-opus-4-8, claude-opus-4-7 and gpt-5.1", () => {
		const SEARCH_WINDOW = [
			bucket("2026-09-01", [
				totals("claude-opus-4-8", [4, 400, 2]),
				totals("claude-opus-4-7", [2, 200, 1]),
				totals("gpt-5.1", [1, 50, 3]),
			]),
			bucket("2026-09-02", [
				totals("claude-opus-4-8", [1, 100, 1]),
				totals("gpt-5.1", [0.5, 25, 1]),
			]),
		];

		it("'opus 4.8' lists only claude-opus-4-8, and pressing it shows its own totals, which are its table row's, not the model that was open's", () => {
			sectionOf(SEARCH_WINDOW);
			openModel("gpt-5.1");
			expect(stat("Cost")).toBe("$1.50");
			type("opus 4.8");
			expect(matches()).toEqual(["claude-opus-4-8"]);
			press("claude-opus-4-8");
			fireEvent.click(screen.getByRole("button", { name: "Claude Opus" }));
			const [, responses, tokens, cost] = rowFor("claude-opus-4-8") as string[];
			expect(dialogs()).toEqual(["Model claude-opus-4-8"]);
			expect(stat("Cost")).toBe(cost);
			expect(stat("Tokens")).toBe(tokens);
			expect(stat("Responses")).toBe(responses);
			expect([cost, tokens, responses]).toEqual(["$5.00", "500", "3"]);
			expect(heading()).toBe(
				"claude-opus-4-8 - $5.00, 500 tokens, 3 responses",
			);
		});

		it("'5 1' lists gpt-5.1, and pressing it shows gpt-5.1's totals", () => {
			sectionOf(SEARCH_WINDOW);
			openModel("Claude Opus");
			type("5 1");
			expect(matches()).toEqual(["gpt-5.1"]);
			press("gpt-5.1");
			expect(dialogs()).toEqual(["Model gpt-5.1"]);
			expect(stat("Cost")).toBe("$1.50");
			expect(stat("Tokens")).toBe("75");
			expect(stat("Responses")).toBe("4");
		});

		it("'opus' lists the family and both versions, in the table's order, and not gpt-5.1", () => {
			sectionOf(SEARCH_WINDOW);
			openModel("gpt-5.1");
			type("opus");
			expect(matches()).toEqual([
				"Claude Opus",
				"claude-opus-4-8",
				"claude-opus-4-7",
			]);
		});
	});

	describe("focus after a switch", () => {
		it("moves focus to the opener without scrolling the page, so the table does not jump back to its row", () => {
			sectionOf(FIVE_DAYS);
			const opener = openModel(OPUS);
			const focus = vi.spyOn(opener, "focus");
			type("haiku");
			const button = match(HAIKU);
			button.focus();
			fireEvent.click(button);
			expect(dialogs()).toEqual([`Model ${HAIKU}`]);
			expect(focus).toHaveBeenCalled();
			for (const call of focus.mock.calls)
				expect(call[0]).toEqual({ preventScroll: true });
		});

		it("Escape closes the drawer and focus is on the row button that opened it first", () => {
			sectionOf(FIVE_DAYS);
			const opener = openModel(OPUS);
			type("haiku");
			press(HAIKU);
			expect(dialogs()).toEqual([`Model ${HAIKU}`]);
			fireEvent.keyDown(document, { key: "Escape" });
			expect(dialogs()).toEqual([]);
			expect(document.activeElement).toBe(opener);
			expect(document.activeElement).not.toBe(detailsButton(HAIKU));
		});

		it("so does the Close button", () => {
			sectionOf(FIVE_DAYS);
			const opener = openModel(OPUS);
			type("haiku");
			press(HAIKU);
			fireEvent.click(closeButton());
			expect(dialogs()).toEqual([]);
			expect(document.activeElement).toBe(opener);
		});

		it("holds after several switches, and one that lands on a family", () => {
			sectionOf(FIVE_DAYS);
			const opener = openModel(OPUS);
			type("haiku");
			press(HAIKU);
			type("sonnet");
			press(FAMILY);
			type("sonnet 4 5");
			press(SONNET_4_5);
			fireEvent.keyDown(document, { key: "Escape" });
			expect(dialogs()).toEqual([]);
			expect(document.activeElement).toBe(opener);
		});

		it("holds when the press is Enter or Space on the match", () => {
			sectionOf(FIVE_DAYS);
			const opener = openModel(OPUS);
			type("haiku");
			pressMatchKey(match(HAIKU), "Enter");
			type("sonnet");
			pressMatchKey(match(FAMILY), " ");
			fireEvent.keyDown(document, { key: "Escape" });
			expect(dialogs()).toEqual([]);
			expect(document.activeElement).toBe(opener);
		});

		it("returns to a family row's button when that is what opened the drawer", () => {
			sectionOf(FIVE_DAYS);
			const opener = openModel(FAMILY);
			type("opus");
			press(OPUS);
			fireEvent.keyDown(document, { key: "Escape" });
			expect(dialogs()).toEqual([]);
			expect(document.activeElement).toBe(opener);
		});

		it("goes to the button that opens the next drawer, not the one that opened the last", () => {
			sectionOf(FIVE_DAYS);
			const first = openModel(OPUS);
			type("haiku");
			press(HAIKU);
			fireEvent.click(closeButton());
			expect(document.activeElement).toBe(first);
			const second = openModel(FAMILY);
			type("haiku");
			press(HAIKU);
			fireEvent.keyDown(document, { key: "Escape" });
			expect(document.activeElement).toBe(second);
			expect(document.activeElement).not.toBe(first);
		});

		it("still closes the drawer on Escape when the button that opened it is no longer on the page", () => {
			sectionOf(FIVE_DAYS);
			const toggle = familyButton(FAMILY);
			fireEvent.click(toggle);
			const opener = openModel(SONNET_4);
			// Collapsing the family takes its version's button off the page.
			fireEvent.click(toggle);
			expect(opener.isConnected).toBe(false);
			type("haiku");
			press(HAIKU);
			fireEvent.keyDown(document, { key: "Escape" });
			expect(dialogs()).toEqual([]);
			// Nothing on the page to return to, so focus is left on the body, not on a removed button.
			expect(document.activeElement).toBe(document.body);
		});
	});
});

// Where each model's cost goes (myusage-gow.52): a thin stacked bar under the notional cost, in
// the model's own rates, and a legend naming the five colours above the table.
describe("the cost mix", () => {
	const M = 1_000_000;
	const card = (
		model: string,
		rates: Partial<NonNullable<RateCard["rates"]>> | null,
	): RateCard => ({
		provider: "p",
		model,
		rates: rates && {
			input: 0,
			output: 0,
			cacheRead: null,
			cacheWrite: null,
			reasoning: null,
			...rates,
		},
		tableKey: model,
		listPrice: false,
		overridden: false,
	});
	const priced = (
		model: string,
		buckets: Partial<Omit<PricedTokens, "provider" | "model">>,
	): PricedTokens => ({
		provider: "p",
		model,
		input: 0,
		output: 0,
		reasoning: 0,
		cacheRead: 0,
		cacheWrite: 0,
		...buckets,
	});

	// Models A and B (each in a family of its own, so both rows show) read the same tokens: a million cache-read tokens and a hundred thousand
	// output tokens. Only their own rates tell them apart.
	const A = row("claude-opus-a", 1.8, 1_100_000);
	const B = row("claude-haiku-b", 1.125, 1_100_000);
	const CARDS = [
		card("claude-opus-a", { cacheRead: 0.3, output: 15 }),
		card("claude-haiku-b", { cacheRead: 0.125, output: 10 }),
	];
	const TOKENS = [
		priced("claude-opus-a", { cacheRead: M, output: 100_000 }),
		priced("claude-haiku-b", { cacheRead: M, output: 100_000 }),
	];
	const withMix = (models: ModelRow[], cards = CARDS, tokens = TOKENS) =>
		section(models, label, [], [], 7, cards, tokens);

	const BAR = /^Cost by token type: /;
	/** The bars in the table, each as its text alternative. */
	const bars = () =>
		within(modelTable())
			.queryAllByRole("img")
			.filter((img) => BAR.test(img.getAttribute("aria-label") ?? ""));
	const barLabels = () => bars().map((bar) => bar.getAttribute("aria-label"));
	/** The table row of the model or family `name`, found by its details button. */
	const rowOf = (name: string) =>
		screen
			.getByRole("button", { name: `${name}, show model details` })
			.closest("tr") as HTMLElement;
	const barIn = (r: HTMLElement) =>
		within(r)
			.queryAllByRole("img")
			.find((img) => BAR.test(img.getAttribute("aria-label") ?? ""));

	it("would fail if faked: each model's bar is its own tokens at its own rates", () => {
		withMix([A, B]);
		// Split by token counts, both would read cache read 90.9%; by fixed ratios, both the same.
		expect(barIn(rowOf("claude-opus-a"))?.getAttribute("aria-label")).toBe(
			"Cost by token type: output 83.3%, cache read 16.7%",
		);
		expect(barIn(rowOf("claude-haiku-b"))?.getAttribute("aria-label")).toBe(
			"Cost by token type: output 88.9%, cache read 11.1%",
		);
	});

	it("draws the bar under the notional cost, in the cost's own cell", () => {
		withMix([A]);
		const cells = rowOf("claude-opus-a").querySelectorAll("td");
		const bar = barIn(rowOf("claude-opus-a")) as HTMLElement;
		expect(cells[3]?.contains(bar)).toBe(true);
		expect(cells[3]?.textContent).toBe("$1.80");
	});

	it("draws only the parts that cost something, in the legend's colours, each as wide as its share", () => {
		withMix([A]);
		const legend = screen.getByRole("list", { name: "Cost by token type" });
		const colours = new Map(
			[...legend.querySelectorAll("li")].map((li) => [
				li.textContent,
				li.querySelector("[data-swatch]")?.getAttribute("data-swatch"),
			]),
		);
		const segments = [
			...(barIn(rowOf("claude-opus-a")) as HTMLElement).querySelectorAll(
				"[data-part]",
			),
		] as HTMLElement[];
		expect(segments.map((s) => s.getAttribute("data-part"))).toEqual([
			"output",
			"cacheRead",
		]);
		expect(segments.map((s) => s.style.width)).toEqual(["83.3%", "16.7%"]);
		expect(segments.map((s) => s.getAttribute("data-swatch"))).toEqual([
			colours.get("output"),
			colours.get("cache read"),
		]);
	});

	it("names the five colours in a legend above the table", () => {
		withMix([A, B]);
		const legend = screen.getByRole("list", { name: "Cost by token type" });
		expect(
			within(legend)
				.getAllByRole("listitem")
				.map((li) => li.textContent),
		).toEqual(["input", "cache read", "cache write", "output", "reasoning"]);
		expect(
			[...legend.querySelectorAll("[data-swatch]")].map((el) =>
				el.getAttribute("data-swatch"),
			),
		).toEqual([
			STACK_COLORS[0],
			STACK_COLORS[1],
			STACK_COLORS[2],
			STACK_COLORS[3],
			STACK_COLORS[4],
		]);
		expect(
			legend.compareDocumentPosition(modelTable()) &
				Node.DOCUMENT_POSITION_FOLLOWING,
		).toBeTruthy();
	});

	it("draws each of the five parts in its colour", () => {
		withMix(
			[A],
			[
				card("claude-opus-a", {
					input: 1,
					output: 1,
					cacheRead: 1,
					cacheWrite: 1,
					reasoning: 1,
				}),
			],
			[
				priced("claude-opus-a", {
					input: 5,
					output: 4,
					cacheRead: 3,
					cacheWrite: 2,
					reasoning: 1,
				}),
			],
		);
		const segments = [
			...(barIn(rowOf("claude-opus-a")) as HTMLElement).querySelectorAll(
				"[data-part]",
			),
		];
		expect(
			segments.map((s) => [
				s.getAttribute("data-part"),
				s.getAttribute("data-swatch"),
			]),
		).toEqual([
			["input", STACK_COLORS[0]],
			["output", STACK_COLORS[3]],
			["cacheRead", STACK_COLORS[1]],
			["cacheWrite", STACK_COLORS[2]],
			["reasoning", STACK_COLORS[4]],
		]);
	});

	it("is a drawing with a text alternative, not a keyboard stop", () => {
		withMix([A]);
		const bar = barIn(rowOf("claude-opus-a")) as HTMLElement;
		expect(bar.hasAttribute("tabindex")).toBe(false);
		expect(bar.querySelector("[tabindex], a, button, input")).toBeNull();
	});

	it("gives a model with no cost no bar, and the rows that have one keep theirs", () => {
		withMix(
			[A, row("claude-sonnet-free", 0, 500, 500)],
			[...CARDS, card("claude-sonnet-free", null)],
			[...TOKENS, priced("claude-sonnet-free", {})],
		);
		expect(barIn(rowOf("claude-sonnet-free"))).toBeUndefined();
		expect(barLabels()).toHaveLength(1);
	});

	it("a family's bar is its versions' parts added up, and each version has its own", () => {
		const SONNET_A = row("claude-sonnet-4-5", 4, 2 * M);
		const SONNET_B = row("claude-sonnet-4", 1, 2 * M);
		const cards = [
			card("claude-sonnet-4-5", { input: 3, output: 15 }),
			card("claude-sonnet-4", { input: 2, output: 10 }),
		];
		const tokens = [
			// 3.00 input + 1.50 output
			priced("claude-sonnet-4-5", { input: M, output: 100_000 }),
			// 2.00 input
			priced("claude-sonnet-4", { input: M }),
		];
		withMix([SONNET_A, SONNET_B], cards, tokens);
		// Input 5.00 and output 1.50 of 6.50: 76.9% and 23.1%, not the two bars' mean.
		expect(barIn(rowOf("Claude Sonnet"))?.getAttribute("aria-label")).toBe(
			"Cost by token type: input 76.9%, output 23.1%",
		);
		fireEvent.click(familyButton("Claude Sonnet"));
		expect(barIn(rowOf("claude-sonnet-4-5"))?.getAttribute("aria-label")).toBe(
			"Cost by token type: input 66.7%, output 33.3%",
		);
		expect(barIn(rowOf("claude-sonnet-4"))?.getAttribute("aria-label")).toBe(
			"Cost by token type: input 100.0%",
		);
	});

	it("has no accessibility violations with the legend and the bars on show", async () => {
		const { container } = withMix([A, B]);
		await expectNoAxeViolations(container);
	});
});

// Non-Claude models (myusage-gow.67): each is its own family, named by its id with a trailing date
// or version marker removed, so dated versions of one model share a row and unrelated models never
// do. A family of one is a plain row, and nothing is called "Other".
describe("ModelTableSection: non-Claude families", () => {
	const GPT5 = "gpt-5";
	const CODEX = "gpt-5-codex";
	const DATED = "gpt-5-2025-08-07";
	// What assistive technology says for the family, which has the undated version's id for a name.
	const FAMILY_NAME = "gpt-5 family";
	const GEMINI = "gemini-2.5-pro";
	const SONNET = "claude-sonnet-4-5";

	// gpt-5-codex $9, gpt-5 $5 and gpt-5-2025-08-07 $1 (gpt-5 family $6), gemini $3, sonnet $2.
	const window = () => [
		bucket("2026-09-01", [
			totals(CODEX, [9, 900, 3]),
			totals(GPT5, [5, 500, 2]),
			totals(DATED, [1, 100, 1]),
			totals(GEMINI, [3, 300, 4]),
			totals(SONNET, [2, 200, 5]),
		]),
	];

	const sectionOf = (days: DayBucket[], previous: PreviousModelTotals[] = []) =>
		render(
			<ModelTableSection
				days={days}
				models={rankModels(days)}
				rates={[]}
				pricedTokens={[]}
				labelFor={modelLabeler(days)}
				windowLabel="Last 5 days"
				previous={previous}
				previousDays={5}
				sameTimeOfDay={false}
			/>,
		);
	const dialogs = () =>
		screen.queryAllByRole("dialog").map((d) => d.getAttribute("aria-label"));
	const openModel = (name: string) =>
		fireEvent.click(
			screen.getByRole("button", { name: `${name}, show model details` }),
		);
	const drawerHeading = () =>
		within(screen.getByRole("dialog")).getByRole("heading", { level: 3 })
			.textContent;
	const earlier = (
		model: string,
		notionalCost: number,
	): PreviousModelTotals => ({
		provider: "p",
		model,
		notionalCost,
		tokens: 0,
		responses: 1,
	});

	it("would fail if faked: gpt-5 and its dated version share one collapsed row, gpt-5-codex and gemini stay plain, Claude is unchanged", () => {
		sectionOf(window());
		expect(table().slice(1)).toEqual([
			[CODEX, "3", "900", "$9.00", expect.any(String)],
			[GPT5, "3", "600", "$6.00", expect.any(String)],
			[GEMINI, "4", "300", "$3.00", expect.any(String)],
			[SONNET, "5", "200", "$2.00", expect.any(String)],
		]);
		// Only the family row has a toggle; the plain rows have none.
		expect(familyButton(GPT5).getAttribute("aria-expanded")).toBe("false");
		expect(
			screen.queryByRole("button", { name: new RegExp(`^${CODEX}$`) }),
		).toBeNull();
		expect(
			screen.queryByRole("button", { name: new RegExp(`^${GEMINI}$`) }),
		).toBeNull();
	});

	it("expanding the gpt-5 family lists its two versions, and not gpt-5-codex", () => {
		sectionOf(window());
		fireEvent.click(familyButton(GPT5));
		expect(bodyLabels()).toEqual([CODEX, GPT5, GPT5, DATED, GEMINI, SONNET]);
		expect(table().slice(3, 5)).toEqual([
			[GPT5, "2", "500", "$5.00", expect.any(String)],
			[DATED, "1", "100", "$1.00", expect.any(String)],
		]);
	});

	it("the family's drawer is titled by its id with the summed totals and lists the two versions", () => {
		sectionOf(window());
		openModel(FAMILY_NAME);
		expect(dialogs()).toEqual([`Model ${FAMILY_NAME}`]);
		expect(drawerHeading()).toBe(`${GPT5} - $6.00, 600 tokens, 3 responses`);
		expect(
			within(screen.getByRole("list", { name: "Versions" }))
				.getAllByRole("listitem")
				.map((item) => item.textContent),
		).toEqual([expect.stringContaining(GPT5), expect.stringContaining(DATED)]);
	});

	it("the drawer's search finds the family by its id, ahead of its versions, and nothing by 'other'", () => {
		sectionOf(window());
		openModel(SONNET);
		const field = within(screen.getByRole("dialog")).getByLabelText(
			"Find a model",
		) as HTMLInputElement;
		const matches = () => {
			const list = within(screen.getByRole("dialog")).queryByRole("list", {
				name: "Matching models",
			});
			return list
				? within(list)
						.getAllByRole("button")
						.map((b) => b.textContent)
				: [];
		};
		fireEvent.change(field, { target: { value: "gpt 5" } });
		expect(matches()).toEqual([CODEX, GPT5, GPT5, DATED]);
		fireEvent.change(field, { target: { value: "other" } });
		expect(matches()).toEqual([]);
		fireEvent.change(field, { target: { value: "gemini" } });
		expect(matches()).toEqual([GEMINI]);
	});

	it("tells the gpt-5 family's details button and share bar from its undated version's, though both read 'gpt-5'", () => {
		sectionOf(window());
		fireEvent.click(familyButton(GPT5));
		const names = (role: "button" | "meter") =>
			screen
				.getAllByRole(role, {
					name: (name) => name.startsWith(GPT5) && !name.startsWith(CODEX),
				})
				.map((el) => el.getAttribute("aria-label"));
		expect(
			screen
				.getAllByRole("button", { name: /, show model details$/ })
				.map((b) => b.getAttribute("aria-label")),
		).toEqual([
			`${CODEX}, show model details`,
			`${FAMILY_NAME}, show model details`,
			`${GPT5}, show model details`,
			`${DATED}, show model details`,
			`${GEMINI}, show model details`,
			`${SONNET}, show model details`,
		]);
		expect(names("meter")).toEqual([
			`${FAMILY_NAME} share of cost`,
			`${GPT5} share of cost`,
			`${DATED} share of cost`,
		]);
		// What is seen does not change: the label cells still read 'gpt-5' twice.
		expect(bodyLabels()).toEqual([CODEX, GPT5, GPT5, DATED, GEMINI, SONNET]);
		// Each name stays unique, so no two controls read alike.
		for (const role of ["button", "meter"] as const) {
			const all = screen
				.getAllByRole(role)
				.map((el) => el.getAttribute("aria-label"))
				.filter((label) => label !== null);
			expect(new Set(all).size, role).toBe(all.length);
		}
	});

	it("keeps the visible text of the family's button, bar and drawer heading as the bare id", () => {
		sectionOf(window());
		expect(familyButton(GPT5).textContent).toBe(GPT5);
		openModel(FAMILY_NAME);
		expect(drawerHeading()).toMatch(new RegExp(`^${GPT5} - `));
	});

	it("labels the family's drawer 'family' and its undated version's drawer by the bare id", () => {
		sectionOf(window());
		fireEvent.click(familyButton(GPT5));
		openModel(FAMILY_NAME);
		expect(dialogs()).toEqual([`Model ${FAMILY_NAME}`]);
		fireEvent.keyDown(document, { key: "Escape" });
		openModel(GPT5);
		expect(dialogs()).toEqual([`Model ${GPT5}`]);
		expect(drawerHeading()).toBe(`${GPT5} - $5.00, 500 tokens, 2 responses`);
	});

	it("does not add 'family' where no version has the family's name: it is already one of a kind", () => {
		const days = [
			bucket("2026-09-01", [
				totals("gpt-4o-2024-05-13", [2, 200, 1]),
				totals("gpt-4o-2024-08-06", [1, 100, 1]),
			]),
		];
		sectionOf(days);
		fireEvent.click(familyButton("gpt-4o"));
		expect(
			screen
				.getAllByRole("button", { name: /, show model details$/ })
				.map((b) => b.getAttribute("aria-label")),
		).toEqual([
			"gpt-4o, show model details",
			"gpt-4o-2024-05-13, show model details",
			"gpt-4o-2024-08-06, show model details",
		]);
		expect(
			screen.getAllByRole("meter").map((m) => m.getAttribute("aria-label")),
		).toEqual([
			"gpt-4o share of cost",
			"gpt-4o-2024-05-13 share of cost",
			"gpt-4o-2024-08-06 share of cost",
		]);
		openModel("gpt-4o");
		expect(dialogs()).toEqual(["Model gpt-4o"]);
	});

	it("does not call a lone gpt-5 'family': a family of one is that model's plain row", () => {
		sectionOf([bucket("2026-09-01", [totals(GPT5, [5, 500, 2])])]);
		expect(
			screen
				.getAllByRole("button", { name: /, show model details$/ })
				.map((b) => b.getAttribute("aria-label")),
		).toEqual([`${GPT5}, show model details`]);
		expect(
			screen.getAllByRole("meter").map((m) => m.getAttribute("aria-label")),
		).toEqual([`${GPT5} share of cost`]);
	});

	it("tells the family from its undated version in the drawer's matches: same text, two names, and each opens its own drawer", () => {
		sectionOf(window());
		openModel(SONNET);
		const search = (query: string) =>
			fireEvent.change(
				within(screen.getByRole("dialog")).getByLabelText("Find a model"),
				{ target: { value: query } },
			);
		const matches = () =>
			within(
				within(screen.getByRole("dialog")).getByRole("list", {
					name: "Matching models",
				}),
			).getAllByRole("button");
		search("gpt 5");
		expect(matches().map((b) => b.textContent)).toEqual([
			CODEX,
			GPT5,
			GPT5,
			DATED,
		]);
		expect(
			matches().map((b) => b.getAttribute("aria-label") ?? b.textContent),
		).toEqual([CODEX, FAMILY_NAME, GPT5, DATED]);
		fireEvent.click(
			within(screen.getByRole("dialog")).getByRole("button", {
				name: FAMILY_NAME,
			}),
		);
		expect(dialogs()).toEqual([`Model ${FAMILY_NAME}`]);
		fireEvent.keyDown(document, { key: "Escape" });
		openModel(SONNET);
		search("gpt 5");
		fireEvent.click(
			within(screen.getByRole("dialog")).getByRole("button", { name: GPT5 }),
		);
		expect(dialogs()).toEqual([`Model ${GPT5}`]);
	});

	it("leaves axe nothing to report with the family's drawer open beside its expanded versions, and its matches listed", async () => {
		sectionOf(window());
		fireEvent.click(familyButton(GPT5));
		openModel(FAMILY_NAME);
		fireEvent.change(
			within(screen.getByRole("dialog")).getByLabelText("Find a model"),
			{ target: { value: "gpt 5" } },
		);
		await expectNoAxeViolations(document.body);
	});

	it("'vs previous' compares a non-Claude family with the same family before, a version the window no longer lists included", () => {
		// Now gpt-5 family is $6 (5 + 1). Before: gpt-5 $2 and a dated version this window lacks, $4.
		sectionOf(
			[
				bucket("2026-09-01", [
					totals(GPT5, [5, 500, 2]),
					totals(DATED, [1, 100, 1]),
					totals(CODEX, [9, 900, 3]),
				]),
			],
			[earlier(GPT5, 2), earlier("gpt-5-20250806", 4), earlier(CODEX, 3)],
		);
		const changes = () =>
			Object.fromEntries(
				allCells()
					.slice(1)
					.map((cells) => [cells[0], cells[5]]),
			);
		expect(changes()).toEqual({
			[CODEX]: "▲ 200%",
			[GPT5]: "● flat",
		});
	});

	it("leaves axe nothing to report with these rows on show, collapsed and expanded", async () => {
		const { container } = sectionOf(window());
		await expectNoAxeViolations(container);
		fireEvent.click(familyButton(GPT5));
		await expectNoAxeViolations(container);
	});
});
