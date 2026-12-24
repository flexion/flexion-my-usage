// @vitest-environment jsdom
import {
	cleanup,
	fireEvent,
	render,
	screen,
	within,
} from "@testing-library/react";
import { afterEach, describe, expect, it } from "vitest";
import type { ModelRow } from "../lib/modelStacks";
import { ModelTableSection, sharePct } from "./ModelTableSection";

afterEach(cleanup);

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

function section(models: ModelRow[], labelFor = label) {
	return render(
		<ModelTableSection
			models={models}
			labelFor={labelFor}
			windowLabel={WINDOW}
		/>,
	);
}

/** Each row's cells' text, header row first: [Model, Responses, Tokens, Notional cost, Share]. */
const table = () =>
	within(screen.getByRole("table"))
		.getAllByRole("row")
		.map((r) =>
			within(r)
				.getAllByRole(r.querySelector("th") ? "columnheader" : "cell")
				.map((c) => c.textContent ?? ""),
		);

const bodyLabels = () =>
	table()
		.slice(1)
		.map((cells) => cells[0]);

const rowTexts = () =>
	within(screen.getByRole("table"))
		.getAllByRole("row")
		.map((r) => r.textContent ?? "");

const familyButton = (name: string) =>
	screen.getByRole("button", { name: new RegExp(name) });

const rankBy = (name: "Cost" | "Tokens" | "Responses") =>
	fireEvent.click(screen.getByRole("button", { name }));

const sortedColumn = () =>
	within(screen.getByRole("table"))
		.getAllByRole("columnheader")
		.filter((th) => th.getAttribute("aria-sort") !== null)
		.map((th) => [th.textContent, th.getAttribute("aria-sort")]);

describe("sharePct", () => {
	it("is a one-decimal percentage, or '-' with nothing to divide by", () => {
		expect(sharePct(1, 3)).toBe("33.3%");
		expect(sharePct(0, 0)).toBe("-");
	});
});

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
		expect(document.querySelectorAll("[aria-expanded]")).toHaveLength(0);
	});

	it("shows the window's invocations and tokens as KPIs, summed over every model, priced or not", () => {
		section(kpiModels());
		const invocations = screen.getByRole("region", { name: "Invocations" });
		expect(invocations.textContent).toContain("4,321");
		expect(invocations.textContent).toContain(WINDOW);
		const tokens = screen.getByRole("region", { name: "Tokens" });
		expect(tokens.textContent).toContain("3.46M");
		expect(tokens.textContent).toContain(WINDOW);
	});

	it("separates thousands in the invocations KPI", () => {
		section([row("claude-opus-4-1", 1, 10, 0, 1_234_567)]);
		expect(
			screen.getByRole("region", { name: "Invocations" }).textContent,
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
				screen.getByRole("region", { name: "Invocations" }).textContent,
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
				models={models(1, 9)}
				labelFor={label}
				windowLabel={WINDOW}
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

	it("unrecognised models fold under an Other family that expands to the per-model rows", () => {
		section([row("mystery-a", 2, 7, 0, 4), row("mystery-b", 1, 3, 0, 1)]);
		expect(table()[1]).toEqual(["Other", "5", "10", "$3.00", "100.0%"]);
		fireEvent.click(familyButton("Other"));
		expect(table().slice(1)).toEqual([
			["Other", "5", "10", "$3.00", "100.0%"],
			["mystery-a", "4", "7", "$2.00", "66.7%"],
			["mystery-b", "1", "3", "$1.00", "33.3%"],
		]);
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
		const rows = within(screen.getByRole("table")).getAllByRole("row");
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
		expect(badge.getAttribute("title")).toBe(
			"Priced from your local price-overrides.json",
		);
		expect(badge.closest("tr")?.textContent).toContain("claude-haiku-4-5");
		expect(screen.getAllByText("override")).toHaveLength(1);
		expect(screen.queryByText("no rate")).toBeNull();
		cleanup();

		section([
			row("claude-sonnet-4-5", 3, 10),
			{ ...row("claude-sonnet-4", 1, 20), overridden: true },
		]);
		expect(screen.getByText("override").closest("tr")?.textContent).toContain(
			"Claude Sonnet",
		);
		fireEvent.click(familyButton("Claude Sonnet"));
		const rows = within(screen.getByRole("table")).getAllByRole("row");
		expect(within(rows[1] as HTMLElement).getByText("override")).toBeTruthy();
		expect(within(rows[2] as HTMLElement).queryByText("override")).toBeNull();
		expect(within(rows[3] as HTMLElement).getByText("override")).toBeTruthy();
	});

	it("explains the override badge beside the no-rate one", () => {
		section([row("claude-opus-4-1", 1, 10)]);
		expect(document.body.textContent).toContain(
			'Models marked "override" are priced from your own price-overrides.json.',
		);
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
		expect(screen.queryByRole("region", { name: "Invocations" })).toBeNull();
	});
});
