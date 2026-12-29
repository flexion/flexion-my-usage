// @vitest-environment jsdom
import {
	cleanup,
	fireEvent,
	render,
	screen,
	waitFor,
	within,
} from "@testing-library/react";
import { StrictMode, useState } from "react";
import { afterEach, describe, expect, it } from "vitest";
import type { DayBucket } from "../../usage-payload";
import { WINDOW as FIVE_DAYS } from "../lib/modelSeries.fixtures.js";
import { type ModelRow, modelLabeler, rankModels } from "../lib/modelStacks";
import { neverLoadDay } from "../loadDay.fixtures.js";
import { DayDetail } from "./DayDetail";
import { ModelTableSection, sharePct } from "./ModelTableSection";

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

function section(models: ModelRow[], labelFor = label, days: DayBucket[] = []) {
	return render(
		<ModelTableSection
			days={days}
			models={models}
			labelFor={labelFor}
			windowLabel={WINDOW}
		/>,
	);
}

/** The By Model table: the first, ahead of the data table an open model drawer carries. */
const modelTable = () => screen.getAllByRole("table")[0] as HTMLElement;

/** Each row's cells' text, header row first: [Model, Responses, Tokens, Notional cost, Share]. */
const table = () =>
	within(modelTable())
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
		// No family, so no toggle: the only [aria-expanded] are the model drawer's own buttons.
		expect(document.querySelectorAll("[aria-expanded]")).toHaveLength(
			screen.getAllByRole("button", { name: /, show model details$/ }).length,
		);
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
				days={[]}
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

/** The By Model table with a button that opens a day's drawer beside it, as the page has both. */
function TableAndDay() {
	const [day, setDay] = useState<DayBucket | null>(null);
	return (
		<>
			<ModelTableSection
				days={FIVE_DAYS}
				models={rankModels(FIVE_DAYS)}
				labelFor={modelLabeler(FIVE_DAYS)}
				windowLabel="Last 5 days"
			/>
			<button type="button" onClick={() => setDay(FIVE_DAYS[2] as DayBucket)}>
				Open day
			</button>
			{day && (
				<DayDetail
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
				labelFor={modelLabeler(window)}
				windowLabel="Last 5 days"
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
			expect(button.getAttribute("aria-label")).toBe(detailsName(visible));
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

	it("a family's drawer table is the per-day sum of its versions", async () => {
		drawerSection();
		openModel(FAMILY);
		const rows = await dataTable("Daily Cost data table");
		expect(rows.map((r) => r[1])).toEqual([
			"$1.25",
			"$1.00",
			"$1.00",
			"$0.50",
			"$0.00",
		]);
		expect(
			within(within(drawer()).getByRole("list", { name: "Versions" }))
				.getAllByRole("listitem")
				.map((li) => li.textContent),
		).toEqual([
			"claude-sonnet-43 responses170 tokens$2.25",
			"claude-sonnet-4-52 responses150 tokens$1.50",
		]);
	});

	it("opening the family toggle expands the family and opens no drawer", () => {
		drawerSection();
		fireEvent.click(familyButton(FAMILY));
		expect(dialogs()).toEqual([]);
		expect(bodyLabels()).toContain("claude-sonnet-4");
	});

	it("carries the 'no rate' and 'override' marks over to the drawer", () => {
		const marked = [
			...FIVE_DAYS.slice(0, 4),
			{
				...(FIVE_DAYS[4] as DayBucket),
				byModel: {
					...(FIVE_DAYS[4] as DayBucket).byModel,
					"p\u0000claude-haiku-4-5": {
						provider: "p",
						model: "claude-haiku-4-5",
						notionalCost: 0,
						tokens: 40,
						unpricedTokens: 40,
						responses: 1,
						overridden: true as const,
					},
				},
			},
		];
		drawerSection(marked);
		openModel(HAIKU);
		expect(within(drawer()).getByText("no rate")).toBeTruthy();
		expect(within(drawer()).getByText("override")).toBeTruthy();
		fireEvent.keyDown(document, { key: "Escape" });
		openModel(OPUS);
		expect(within(drawer()).queryByText("no rate")).toBeNull();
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
					labelFor={modelLabeler(window)}
					windowLabel="Last 5 days"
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
					labelFor={modelLabeler(days)}
					windowLabel="Last 5 days"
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
