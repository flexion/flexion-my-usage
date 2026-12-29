// @vitest-environment jsdom
// The model drawer, rendered for real in jsdom and driven with real DOM events: the model's (or
// family's) totals, share, days used and heaviest day, its daily chart and that chart's text
// alternative (a sentence and a data table), the Cost | Tokens toggle, and axe over the open
// drawer. The window is the five days in lib/modelSeries.fixtures.ts, in which each model has a
// pattern of its own, so a drawer that drew the window's totals or another model's days cannot
// pass.
import {
	cleanup,
	fireEvent,
	render,
	screen,
	waitFor,
	within,
} from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { DayBucket } from "../../usage-payload";
import { expectNoAxeViolations } from "../a11y.fixtures.js";
import { bucket, totals, WINDOW } from "../lib/modelSeries.fixtures.js";
import { type ModelRow, modelLabeler, rankModels } from "../lib/modelStacks";
import { ModelDetail } from "./ModelDetail";
import { ModelTableSection } from "./ModelTableSection";

afterEach(cleanup);
afterEach(() => {
	document.body.style.paddingRight = "";
});

const labelFor = modelLabeler(WINDOW);
const rowsOf = (days: DayBucket[], ...keys: string[]): ModelRow[] =>
	rankModels(days).filter((row) => keys.includes(row.key));

const OPUS = "p/claude-opus-4-1";
const HAIKU = "p/claude-haiku-4-5";
const SONNETS = ["p/claude-sonnet-4-5", "p/claude-sonnet-4"];

function open(
	title: string,
	keys: string[],
	days: DayBucket[] = WINDOW,
	onClose: () => void = () => {},
) {
	return render(
		<ModelDetail
			title={title}
			rows={rowsOf(days, ...keys)}
			days={days}
			labelFor={modelLabeler(days)}
			onClose={onClose}
		/>,
	);
}

const dialog = () => screen.getByRole("dialog");

/** The drawer's figure under a term: Cost, Responses, Tokens, Share of window, Days used, Heaviest day. */
const stat = (term: string) =>
	[...dialog().querySelectorAll("dt")].find((dt) => dt.textContent === term)
		?.nextElementSibling?.textContent;

const measure = (name: "Cost" | "Tokens") =>
	fireEvent.click(
		within(within(dialog()).getByRole("group", { name: "Measure" })).getByRole(
			"button",
			{ name },
		),
	);

const chart = () =>
	within(dialog()).getByRole("img", { name: /^Daily (Cost|Tokens) of / });

/** The data table's rows (header first) as cell text, opened the way a reader opens it. */
async function tableOf(name: string): Promise<string[][]> {
	const summary = within(dialog()).getByText(name);
	expect(summary.tagName).toBe("SUMMARY");
	const details = summary.closest("details") as HTMLDetailsElement;
	if (!details.open) fireEvent.click(summary);
	await waitFor(() => expect(details.querySelector("table")).not.toBeNull());
	return [...details.querySelectorAll("tr")].map((row) =>
		[...row.querySelectorAll("th, td")].map((cell) => cell.textContent ?? ""),
	);
}

const cost = (cell: string | undefined) => Number(cell?.replace("$", ""));

describe("ModelDetail", () => {
	it("is a labeled dialog headed by the model's totals over the window", () => {
		open("claude-opus-4-1", [OPUS]);
		expect(screen.getByRole("dialog", { name: "Model claude-opus-4-1" })).toBe(
			dialog(),
		);
		expect(
			within(dialog()).getByRole("heading", { level: 3 }).textContent,
		).toBe("claude-opus-4-1 - $7.00, 700 tokens, 4 responses");
	});

	it("states its cost, responses and tokens, its share of the window's cost, the days it was used out of the window's, and its heaviest day", () => {
		open("claude-opus-4-1", [OPUS]);
		expect(stat("Cost")).toBe("$7.00");
		expect(stat("Responses")).toBe("4");
		expect(stat("Tokens")).toBe("700");
		// 7.00 of the window's 17.25.
		expect(stat("Share of window")).toBe("40.6%");
		expect(stat("Days used")).toBe("3 of 5");
		expect(stat("Heaviest day")).toBe("2026-09-01 - $4.00");
	});

	it("states another model's own figures, not the first one's", () => {
		open("claude-haiku-4-5", [HAIKU]);
		expect(stat("Cost")).toBe("$6.50");
		expect(stat("Responses")).toBe("6");
		expect(stat("Tokens")).toBe("850");
		expect(stat("Share of window")).toBe("37.7%");
		expect(stat("Days used")).toBe("4 of 5");
		// $3.00 on 31 Aug and on 2 Sep: the earlier.
		expect(stat("Heaviest day")).toBe("2026-08-31 - $3.00");
	});

	it("opens on Cost, and Tokens switches the share and the heaviest day to tokens", () => {
		open("claude-haiku-4-5", [HAIKU]);
		const pressed = (name: string) =>
			within(dialog())
				.getByRole("button", { name })
				.getAttribute("aria-pressed");
		expect(pressed("Cost")).toBe("true");
		expect(pressed("Tokens")).toBe("false");
		measure("Tokens");
		expect(pressed("Cost")).toBe("false");
		expect(pressed("Tokens")).toBe("true");
		// 850 of the window's 1,870 tokens; 500 on 2 Sep.
		expect(stat("Share of window")).toBe("45.5%");
		expect(stat("Heaviest day")).toBe("2026-09-02 - 500");
		// The totals are for the window whichever measure the chart shows.
		expect(stat("Cost")).toBe("$6.50");
		expect(stat("Tokens")).toBe("850");
	});

	it("draws a bar for each day the model was used, and labels the axis on the calendar, with the month's name where it begins", () => {
		const { container } = open("claude-opus-4-1", [OPUS]);
		// Three of the five days: a day with no usage has no bar, but has its place on the axis.
		expect(container.querySelectorAll(".recharts-bar-rectangle")).toHaveLength(
			3,
		);
		expect(
			[
				...container.querySelectorAll(
					".recharts-xAxis-tick-labels .recharts-cartesian-axis-tick-value",
				),
			].map((t) => t.textContent),
		).toEqual(["Aug 30", "31", "Sep", "2", "3"]);
	});

	it.each([
		["a model", "claude-opus-4-1", [OPUS]],
		["a family", "Claude Sonnet", SONNETS],
	])(
		"hovering a bar of %s names it in the tooltip, as the drawer does",
		async (_kind, title, keys) => {
			const { container } = open(title, keys);
			fireEvent.mouseEnter(
				container.querySelector(".recharts-bar-rectangle") as Element,
			);
			fireEvent.mouseMove(
				container.querySelector(".recharts-wrapper") as Element,
				{ clientX: 200, clientY: 100 },
			);
			await waitFor(() =>
				expect(
					container.querySelector(".recharts-tooltip-wrapper")?.textContent,
				).toContain(title),
			);
		},
	);

	it("gives the chart a sentence for its name, and the same figures as a data table", async () => {
		open("claude-opus-4-1", [OPUS]);
		expect(chart().getAttribute("aria-label")).toBe(
			"Daily Cost of claude-opus-4-1, 5 days from 2026-08-30 to 2026-09-03. Total $7.00, highest day 2026-09-01 at $4.00. The data table below has every figure.",
		);
		expect(await tableOf("Daily Cost data table")).toEqual([
			["Day", "claude-opus-4-1"],
			["2026-08-30", "$1.00"],
			["2026-08-31", "$0.00"],
			["2026-09-01", "$4.00"],
			["2026-09-02", "$0.00"],
			["2026-09-03", "$2.00"],
		]);
	});

	it("Tokens switches the chart's sentence and its data table to tokens", async () => {
		open("claude-haiku-4-5", [HAIKU]);
		measure("Tokens");
		expect(chart().getAttribute("aria-label")).toBe(
			"Daily Tokens of claude-haiku-4-5, 5 days from 2026-08-30 to 2026-09-03. Total 850, highest day 2026-09-02 at 500. The data table below has every figure.",
		);
		expect(await tableOf("Daily Tokens data table")).toEqual([
			["Day", "claude-haiku-4-5"],
			["2026-08-30", "25"],
			["2026-08-31", "300"],
			["2026-09-01", "0"],
			["2026-09-02", "500"],
			["2026-09-03", "25"],
		]);
		measure("Cost");
		expect(chart().getAttribute("aria-label")).toMatch(/^Daily Cost of /);
	});

	describe("would fail if faked: each model's table is its own days, adding up to its row", () => {
		it("claude-haiku-4-5", async () => {
			open("claude-haiku-4-5", [HAIKU]);
			const rows = (await tableOf("Daily Cost data table")).slice(1);
			expect(rows).toEqual([
				["2026-08-30", "$0.25"],
				["2026-08-31", "$3.00"],
				["2026-09-01", "$0.00"],
				["2026-09-02", "$3.00"],
				["2026-09-03", "$0.25"],
			]);
			expect(rows.reduce((sum, r) => sum + cost(r[1]), 0)).toBe(6.5);
			expect(stat("Cost")).toBe("$6.50");
		});

		it("the table follows the model when the drawer is given another", async () => {
			const view = open("claude-opus-4-1", [OPUS]);
			expect((await tableOf("Daily Cost data table"))[1]).toEqual([
				"2026-08-30",
				"$1.00",
			]);
			view.rerender(
				<ModelDetail
					title="claude-haiku-4-5"
					rows={rowsOf(WINDOW, HAIKU)}
					days={WINDOW}
					labelFor={labelFor}
					onClose={() => {}}
				/>,
			);
			expect((await tableOf("Daily Cost data table"))[1]).toEqual([
				"2026-08-30",
				"$0.25",
			]);
		});
	});

	describe("a family", () => {
		const open_ = () => open("Claude Sonnet", SONNETS);

		it("totals its versions, and is headed and labeled by the family's name", () => {
			open_();
			expect(screen.getByRole("dialog", { name: "Model Claude Sonnet" })).toBe(
				dialog(),
			);
			expect(
				within(dialog()).getByRole("heading", { level: 3 }).textContent,
			).toBe("Claude Sonnet - $3.75, 320 tokens, 5 responses");
			expect(stat("Share of window")).toBe("21.7%");
			expect(stat("Days used")).toBe("4 of 5");
			// A day neither version peaks on: 4.5 peaks on 1 Sep and 4 on 31 Aug.
			expect(stat("Heaviest day")).toBe("2026-08-30 - $1.25");
		});

		it("charts the per-day sum of its versions", async () => {
			open_();
			expect(chart().getAttribute("aria-label")).toBe(
				"Daily Cost of Claude Sonnet, 5 days from 2026-08-30 to 2026-09-03. Total $3.75, highest day 2026-08-30 at $1.25. The data table below has every figure.",
			);
			expect(await tableOf("Daily Cost data table")).toEqual([
				["Day", "Claude Sonnet"],
				["2026-08-30", "$1.25"],
				["2026-08-31", "$1.00"],
				["2026-09-01", "$1.00"],
				["2026-09-02", "$0.50"],
				["2026-09-03", "$0.00"],
			]);
			measure("Tokens");
			expect(await tableOf("Daily Tokens data table")).toEqual([
				["Day", "Claude Sonnet"],
				["2026-08-30", "110"],
				["2026-08-31", "70"],
				["2026-09-01", "100"],
				["2026-09-02", "40"],
				["2026-09-03", "0"],
			]);
		});

		it("lists its versions, each with its responses, tokens and cost", () => {
			open_();
			expect(
				within(within(dialog()).getByRole("list", { name: "Versions" }))
					.getAllByRole("listitem")
					.map((li) => li.textContent),
			).toEqual([
				"claude-sonnet-43 responses170 tokens$2.25",
				"claude-sonnet-4-52 responses150 tokens$1.50",
			]);
		});

		it("a single model has no list of versions", () => {
			open("claude-opus-4-1", [OPUS]);
			expect(
				within(dialog()).queryByRole("list", { name: "Versions" }),
			).toBeNull();
		});
	});

	describe("the marks the table's rows carry", () => {
		// One Sonnet version has tokens no rate covered (400 and 200 on two days) and nothing else,
		// the other is priced from an override and nothing else; Opus has neither.
		const days = [
			bucket("2026-09-01", [
				totals("claude-sonnet-4-5", [0, 400, 1], { unpricedTokens: 400 }),
				totals("claude-sonnet-4", [1, 60, 1], { overridden: true }),
				totals("claude-opus-4-1", [1, 100, 1]),
			]),
			bucket("2026-09-02", [
				totals("claude-sonnet-4-5", [0, 200, 1], { unpricedTokens: 200 }),
			]),
		];
		const noRate = () => within(dialog()).queryByText("no rate");
		const override = () => within(dialog()).queryByText("override");
		const listPrice = () => within(dialog()).queryByText("list price");

		it("a model with tokens no rate covered says 'no rate' and how many, and not 'override'", () => {
			open("claude-sonnet-4-5", ["p/claude-sonnet-4-5"], days);
			expect(noRate()?.getAttribute("title")).toBe(
				"600 tokens had no published rate",
			);
			expect(override()).toBeNull();
		});

		it("a model priced from an override says 'override', and not 'no rate'", () => {
			open("claude-sonnet-4", ["p/claude-sonnet-4"], days);
			expect(override()?.getAttribute("title")).toContain(
				"price-overrides.json",
			);
			expect(noRate()).toBeNull();
		});

		it("a model with a list-priced response says 'list price', what that means and how far off it can be, and nothing else", () => {
			const listed = [
				bucket("2026-09-01", [
					totals("claude-sonnet-4", [1, 60, 1], { listPriced: true }),
				]),
				bucket("2026-09-02", [totals("claude-sonnet-4", [1, 60, 1])]),
			];
			open("claude-sonnet-4", ["p/claude-sonnet-4"], listed);
			const title = listPrice()?.getAttribute("title");
			expect(title).toContain("model maker's list price");
			expect(title).toContain("10% or more");
			expect(noRate()).toBeNull();
			expect(override()).toBeNull();
		});

		it("a model priced from an override, or by its own provider's rule, does not say 'list price'", () => {
			open("claude-sonnet-4", ["p/claude-sonnet-4"], days);
			expect(listPrice()).toBeNull();
			cleanup();
			open("claude-opus-4-1", [OPUS], days);
			expect(listPrice()).toBeNull();
		});

		it("a family says 'list price' when any of its versions does", () => {
			const listed = [
				bucket("2026-09-01", [
					totals("claude-sonnet-4-5", [1, 60, 1], { listPriced: true }),
					totals("claude-sonnet-4", [1, 60, 1]),
				]),
			];
			open("Claude Sonnet", SONNETS, listed);
			expect(listPrice()).toBeTruthy();
		});

		it("a model can carry both marks", () => {
			const both = [
				bucket("2026-09-01", [
					totals("claude-sonnet-4", [0, 60, 1], {
						unpricedTokens: 60,
						overridden: true,
					}),
				]),
			];
			open("claude-sonnet-4", ["p/claude-sonnet-4"], both);
			expect(noRate()?.getAttribute("title")).toBe(
				"60 tokens had no published rate",
			);
			expect(override()).toBeTruthy();
		});

		it("a model with tokens no rate covered and a list-priced response says both 'no rate' and 'list price'", () => {
			const both = [
				bucket("2026-09-01", [
					totals("claude-sonnet-4", [0, 60, 1], {
						unpricedTokens: 60,
						listPriced: true,
					}),
				]),
			];
			open("claude-sonnet-4", ["p/claude-sonnet-4"], both);
			expect(noRate()?.getAttribute("title")).toBe(
				"60 tokens had no published rate",
			);
			expect(listPrice()).toBeTruthy();
			expect(override()).toBeNull();
		});

		it("a family carries each mark when any of its versions does, though no one version has both", () => {
			open("Claude Sonnet", SONNETS, days);
			expect(noRate()?.getAttribute("title")).toBe(
				"600 tokens had no published rate",
			);
			expect(override()).toBeTruthy();
		});

		it("a model with neither carries neither", () => {
			open("claude-opus-4-1", [OPUS], days);
			expect(noRate()).toBeNull();
			expect(override()).toBeNull();
		});
	});

	describe("a model with no published rate: all its cost is $0", () => {
		const days = [
			bucket("2026-09-01", [
				totals("mystery", [0, 300, 1], { unpricedTokens: 300 }),
			]),
			bucket("2026-09-02", [
				totals("mystery", [0, 100, 1], { unpricedTokens: 100 }),
			]),
			bucket("2026-09-03", []),
		];

		it("has no share of cost and no heaviest day by cost, but has both by tokens", () => {
			open("mystery", ["p/mystery"], days);
			expect(stat("Cost")).toBe("$0.00");
			expect(stat("Days used")).toBe("2 of 3");
			expect(stat("Share of window")).toBe("-");
			expect(stat("Heaviest day")).toBe("-");
			measure("Tokens");
			expect(stat("Share of window")).toBe("100.0%");
			expect(stat("Heaviest day")).toBe("2026-09-01 - 300");
		});
	});

	it("calls onClose on Escape and on its Close button", () => {
		const onClose = vi.fn();
		open("claude-opus-4-1", [OPUS], WINDOW, onClose);
		fireEvent.keyDown(document, { key: "Escape" });
		expect(onClose).toHaveBeenCalledTimes(1);
		fireEvent.click(within(dialog()).getByRole("button", { name: "Close" }));
		expect(onClose).toHaveBeenCalledTimes(2);
	});

	describe("accessibility", () => {
		it("axe finds no violation with a model's drawer open, on Cost, on Tokens and with the data table open", async () => {
			open("claude-opus-4-1", [OPUS]);
			await expectNoAxeViolations(document.body);
			measure("Tokens");
			await expectNoAxeViolations(document.body);
			await tableOf("Daily Tokens data table");
			await expectNoAxeViolations(document.body);
		});

		it("axe finds no violation with a family's drawer open, versions listed", async () => {
			open("Claude Sonnet", SONNETS);
			expect(
				within(dialog()).getByRole("list", { name: "Versions" }),
			).toBeTruthy();
			await expectNoAxeViolations(document.body);
		});

		it("axe finds no violation with the drawer open beside the By Model table, as the page has it", async () => {
			render(
				<ModelTableSection
					days={WINDOW}
					models={rankModels(WINDOW)}
					labelFor={labelFor}
					windowLabel="Last 5 days"
					previous={[]}
					previousDays={5}
				/>,
			);
			fireEvent.click(
				screen.getByRole("button", {
					name: "claude-opus-4-1, show model details",
				}),
			);
			expect(screen.getByRole("dialog")).toBeTruthy();
			await expectNoAxeViolations(document.body);
		});
	});
});
