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
import type { DayBucket, PricedTokens, RateCard } from "../../usage-payload";
import { expectNoAxeViolations } from "../a11y.fixtures.js";
import { MONEY_AXIS_WIDTH } from "../lib/chartTheme";
import { groupModelFamilies } from "../lib/modelFamily";
import { bucket, totals, WINDOW } from "../lib/modelSeries.fixtures.js";
import { type ModelRow, modelLabeler, rankModels } from "../lib/modelStacks";
import { pressMatchKey } from "../pressMatch.fixtures.js";
import { ModelDetail } from "./ModelDetail";
import { ModelTableSection } from "./ModelTableSection";

afterEach(cleanup);
afterEach(() => {
	document.body.style.paddingRight = "";
});

const labelFor = modelLabeler(WINDOW);
/** The window's models grouped as the By Model table has them, ranked by cost. */
const familiesOf = (days: DayBucket[]) =>
	groupModelFamilies(rankModels(days), "cost");
const rowsOf = (days: DayBucket[], ...keys: string[]): ModelRow[] =>
	rankModels(days).filter((row) => keys.includes(row.key));

const OPUS = "p/claude-opus-4-1";
const HAIKU = "p/claude-haiku-4-5";
const SONNETS = ["p/claude-sonnet-4-5", "p/claude-sonnet-4"];

/** A rate card for a model of the fixtures' provider "p"; each rate is USD per million tokens. */
const card = (model: string, over: Partial<RateCard> = {}): RateCard => ({
	provider: "p",
	model,
	rates: {
		input: 3,
		output: 15,
		cacheRead: 0.3,
		cacheWrite: 3.75,
		reasoning: null,
	},
	tableKey: model,
	listPrice: false,
	overridden: false,
	...over,
});

/** Every model of the window with rates of its own, so a block drawn from another model's shows. */
const RATES: RateCard[] = [
	card("claude-opus-4-1", {
		rates: {
			input: 5,
			output: 25,
			cacheRead: 0.5,
			cacheWrite: 6.25,
			reasoning: null,
		},
	}),
	card("claude-haiku-4-5", {
		rates: {
			input: 1,
			output: 5,
			cacheRead: 0.1,
			cacheWrite: 1.25,
			reasoning: null,
		},
	}),
	card("claude-sonnet-4-5"),
	card("claude-sonnet-4", {
		rates: {
			input: 2.5,
			output: 12,
			cacheRead: 0.25,
			cacheWrite: 3,
			reasoning: null,
		},
	}),
];

function open(
	title: string,
	keys: string[],
	days: DayBucket[] = WINDOW,
	onClose: () => void = () => {},
	rates: RateCard[] = RATES,
	onSwitch: (id: string) => void = () => {},
	pricedTokens: PricedTokens[] = [],
) {
	return render(
		<ModelDetail
			title={title}
			rows={rowsOf(days, ...keys)}
			days={days}
			rates={rates}
			pricedTokens={pricedTokens}
			labelFor={modelLabeler(days)}
			families={familiesOf(days)}
			onSwitch={onSwitch}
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
					rates={RATES}
					pricedTokens={[]}
					labelFor={labelFor}
					families={familiesOf(WINDOW)}
					onSwitch={() => {}}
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

	// The rates the page priced the model with (myusage-gow.51): the data route's rate card for
	// each model, shown as a small table in USD per million tokens and a line on where they came from.
	describe("the Rates block", () => {
		const block = (name: string) =>
			within(dialog()).getByRole("table", {
				name: new RegExp(`^Rates for ${name},`),
			});
		/** A block's rows as [rate, value], in the order they are shown. */
		const rateRows = (name: string) =>
			[...block(name).querySelectorAll("tbody tr")].map((tr) =>
				[...tr.querySelectorAll("th, td")].map((cell) => cell.textContent),
			);
		/** The whole Rates block: its heading, and each version's table and notes. */
		const ratesBlock = () =>
			within(dialog()).getByRole("region", { name: "Rates" });
		/** What the block says in words, the table's cells included. */
		const sourceNote = () => ratesBlock().textContent ?? "";
		/** One version's part of a family's block: its name, its table and what it says. */
		const versionBlock = (name: string) =>
			block(name).parentElement as HTMLElement;
		const source = (name: string) => versionBlock(name).textContent ?? "";

		it("is headed Rates, and its table is named for the model", () => {
			open("claude-opus-4-1", [OPUS]);
			expect(
				within(ratesBlock()).getByRole("heading", { name: "Rates" }),
			).toBeTruthy();
			expect(block("claude-opus-4-1")).toBeTruthy();
		});

		it("shows the five rows, in USD per million tokens, with the model's own figures", () => {
			open("claude-opus-4-1", [OPUS]);
			expect(rateRows("claude-opus-4-1")).toEqual([
				["Input", "$5.00"],
				["Cache read", "$0.50"],
				["Cache write", "$6.25"],
				["Output", "$25.00"],
				["Reasoning", "billed as output"],
			]);
			expect(
				within(block("claude-opus-4-1")).getByText(/USD per million tokens/),
			).toBeTruthy();
		});

		it("lists a 1-hour cache write row, after the cache write one, for an entry that has the rate and none for an entry that does not", () => {
			open("claude-opus-4-1", [OPUS], WINDOW, () => {}, [
				card("claude-opus-4-1", {
					rates: {
						input: 5,
						output: 25,
						cacheRead: 0.5,
						cacheWrite: 6.25,
						cacheWrite1h: 10,
						reasoning: null,
					},
				}),
			]);
			expect(rateRows("claude-opus-4-1")).toEqual([
				["Input", "$5.00"],
				["Cache read", "$0.50"],
				["Cache write", "$6.25"],
				["Cache write (1 hour)", "$10.00"],
				["Output", "$25.00"],
				["Reasoning", "billed as output"],
			]);
			cleanup();
			// RATES' entry for the same model has no 1-hour rate.
			open("claude-opus-4-1", [OPUS]);
			expect(rateRows("claude-opus-4-1").map(([name]) => name)).toEqual([
				"Input",
				"Cache read",
				"Cache write",
				"Output",
				"Reasoning",
			]);
		});

		describe("long-context tiers", () => {
			const tierCard = card("claude-opus-4-1", {
				rates: {
					input: 3,
					output: 15,
					cacheRead: 0.3,
					cacheWrite: 3.75,
					reasoning: null,
					tiers: [
						{
							threshold: 200_000,
							input: 6,
							output: 22.5,
							cacheRead: 0.6,
							cacheWrite: 3.75,
							cacheWrite1h: 12,
							reasoning: null,
						},
						{
							threshold: 512_000,
							input: 12,
							output: 30,
							cacheRead: null,
							cacheWrite: null,
							reasoning: 40,
						},
					],
				},
			});
			const tierTable = (threshold: string) =>
				within(dialog()).getByRole("table", {
					name: `Rates above ${threshold} tokens for claude-opus-4-1, USD per million tokens`,
				});
			const tierRows = (threshold: string) =>
				[...tierTable(threshold).querySelectorAll("tbody tr")].map((tr) =>
					[...tr.querySelectorAll("th, td")].map((cell) => cell.textContent),
				);

			it("lists each tier's rates under the base ones, with its threshold, for a model that has a tier", () => {
				open("claude-opus-4-1", [OPUS], WINDOW, () => {}, [tierCard]);
				expect(rateRows("claude-opus-4-1")[0]).toEqual(["Input", "$3.00"]);
				expect(tierRows("200,000")).toEqual([
					["Input", "$6.00"],
					["Cache read", "$0.60"],
					["Cache write", "$3.75"],
					["Cache write (1 hour)", "$12.00"],
					["Output", "$22.50"],
					["Reasoning", "billed as output"],
				]);
				expect(tierRows("512,000")).toEqual([
					["Input", "$12.00"],
					["Cache read", "none"],
					["Cache write", "none"],
					["Output", "$30.00"],
					["Reasoning", "$40.00"],
				]);
				const note = ratesBlock().textContent ?? "";
				expect(note).toContain(
					"A response whose input, cache read and cache write tokens add up to more than 200,000 is priced, all of its tokens, at",
				);
				// The base table comes first.
				expect(
					block("claude-opus-4-1").compareDocumentPosition(
						tierTable("200,000"),
					) & Node.DOCUMENT_POSITION_FOLLOWING,
				).toBeTruthy();
			});

			it("shows no tier rows for a model without a tier", () => {
				open("claude-opus-4-1", [OPUS]);
				expect(
					within(dialog()).queryByRole("table", { name: /^Rates above/ }),
				).toBeNull();
				expect(ratesBlock().textContent).not.toMatch(/more than/);
			});
		});

		it("shows a rate that needs more places than cents as it is, never rounded to one", () => {
			open("claude-opus-4-1", [OPUS], WINDOW, () => {}, [
				card("claude-opus-4-1", {
					rates: {
						input: 0.075,
						output: 0.3,
						cacheRead: 0.01875,
						cacheWrite: 0.1,
						reasoning: 0.0625,
					},
				}),
			]);
			expect(rateRows("claude-opus-4-1")).toEqual([
				["Input", "$0.075"],
				["Cache read", "$0.01875"],
				["Cache write", "$0.10"],
				["Output", "$0.30"],
				["Reasoning", "$0.0625"],
			]);
		});

		it("shows a reasoning rate of its own instead of 'billed as output'", () => {
			open("claude-opus-4-1", [OPUS], WINDOW, () => {}, [
				card("claude-opus-4-1", {
					rates: {
						input: 1,
						output: 5,
						cacheRead: 0.1,
						cacheWrite: 1.25,
						reasoning: 10,
					},
				}),
			]);
			expect(rateRows("claude-opus-4-1")[4]).toEqual(["Reasoning", "$10.00"]);
		});

		it("reads 'none' for a rate the entry does not have, and says the responses with tokens of that kind are unpriced", () => {
			open("claude-opus-4-1", [OPUS], WINDOW, () => {}, [
				card("claude-opus-4-1", {
					rates: {
						input: 3,
						output: 15,
						cacheRead: null,
						cacheWrite: null,
						reasoning: null,
					},
				}),
			]);
			expect(rateRows("claude-opus-4-1")).toEqual([
				["Input", "$3.00"],
				["Cache read", "none"],
				["Cache write", "none"],
				["Output", "$15.00"],
				["Reasoning", "billed as output"],
			]);
			const notes = [...ratesBlock().querySelectorAll("p")]
				.map((p) => p.textContent ?? "")
				.filter((text) => /unpriced/.test(text));
			expect(notes.some((text) => /cache read/i.test(text))).toBe(true);
			expect(notes.some((text) => /cache write/i.test(text))).toBe(true);
		});

		it("pairs each unpriced-cache note with its own missing rate", () => {
			const notesFor = (
				cacheRead: number | null,
				cacheWrite: number | null,
			) => {
				open("claude-opus-4-1", [OPUS], WINDOW, () => {}, [
					card("claude-opus-4-1", {
						rates: {
							input: 3,
							output: 15,
							cacheRead,
							cacheWrite,
							reasoning: null,
						},
					}),
				]);
				const notes = [...ratesBlock().querySelectorAll("p")]
					.map((p) => p.textContent ?? "")
					.filter((text) => /unpriced/.test(text));
				cleanup();
				return notes;
			};
			const noWrite = notesFor(0.3, null);
			expect(noWrite.some((text) => /cache write/i.test(text))).toBe(true);
			expect(noWrite.some((text) => /cache read/i.test(text))).toBe(false);
			const noRead = notesFor(null, 3.75);
			expect(noRead.some((text) => /cache read/i.test(text))).toBe(true);
			expect(noRead.some((text) => /cache write/i.test(text))).toBe(false);
		});

		it("makes no note about unpriced responses when every rate is there", () => {
			open("claude-opus-4-1", [OPUS]);
			expect(sourceNote()).not.toMatch(/unpriced/);
		});

		it("names the price-table key that matched, as the provider's own entry", () => {
			open("claude-opus-4-1", [OPUS], WINDOW, () => {}, [
				card("claude-opus-4-1", { tableKey: "bedrock_mantle/openai.gpt-5.5" }),
			]);
			const text = sourceNote();
			expect(text).toContain("bedrock_mantle/openai.gpt-5.5");
			expect(text).toMatch(/this provider's own price/);
			expect(text).not.toMatch(/list price/);
			expect(text).not.toMatch(/price-overrides/);
		});

		it("says a list-price fallback is the model maker's list price, naming its key", () => {
			open("claude-opus-4-1", [OPUS], WINDOW, () => {}, [
				card("claude-opus-4-1", {
					tableKey: "claude-opus-4-7",
					listPrice: true,
				}),
			]);
			const text = sourceNote();
			expect(text).toContain("claude-opus-4-7");
			expect(text).toMatch(/list price/);
			expect(text).toMatch(/model maker/);
		});

		it("says an override supplied the rates and names the table key the remaining ones came from", () => {
			open("claude-opus-4-1", [OPUS], WINDOW, () => {}, [
				card("claude-opus-4-1", {
					overridden: true,
					tableKey: "claude-opus-4-5",
				}),
			]);
			const text = sourceNote();
			expect(text).toMatch(/price-overrides\.json/);
			expect(text).toContain("claude-opus-4-5");
		});

		it("says an override with no table entry behind it supplied the rates, and names no key", () => {
			open("claude-opus-4-1", [OPUS], WINDOW, () => {}, [
				card("claude-opus-4-1", { overridden: true, tableKey: null }),
			]);
			const text = sourceNote();
			expect(text).toMatch(/price-overrides\.json/);
			expect(text).not.toMatch(/table/);
		});

		it("says 'No published rate' for a model with none, and gives the key an override needs", () => {
			open("claude-opus-4-1", [OPUS], WINDOW, () => {}, [
				card("claude-opus-4-1", { rates: null, tableKey: null }),
			]);
			const text = sourceNote();
			expect(text).toContain("No published rate");
			// The provider, a slash, the model id as recorded: what Needs pricing gives.
			expect(text).toContain("p/claude-opus-4-1");
			expect(text).toMatch(/price-overrides\.json/);
			expect(
				within(dialog()).queryByRole("table", { name: /^Rates for/ }),
			).toBeNull();
		});

		it("gives a model with no card no block rather than someone else's", () => {
			open("claude-opus-4-1", [OPUS], WINDOW, () => {}, [
				card("claude-haiku-4-5"),
			]);
			expect(
				within(dialog()).queryByRole("region", { name: "Rates" }),
			).toBeNull();
			expect(
				within(dialog()).queryByRole("table", { name: /^Rates for/ }),
			).toBeNull();
		});

		it("a family shows one block per version, under the version's name, each with its own rates and source", () => {
			open("Claude Sonnet", SONNETS, WINDOW, () => {}, [
				card("claude-sonnet-4-5"),
				card("claude-sonnet-4", {
					rates: {
						input: 2.5,
						output: 12,
						cacheRead: 0.25,
						cacheWrite: 3,
						reasoning: null,
					},
					tableKey: "claude-sonnet-4-20250514",
					listPrice: true,
				}),
			]);
			expect(
				within(ratesBlock()).getAllByRole("table", { name: /^Rates for/ }),
			).toHaveLength(2);
			expect(
				within(ratesBlock()).getByRole("heading", {
					name: "claude-sonnet-4-5",
				}),
			).toBeTruthy();
			expect(
				within(ratesBlock()).getByRole("heading", { name: "claude-sonnet-4" }),
			).toBeTruthy();
			expect(rateRows("claude-sonnet-4-5")[0]).toEqual(["Input", "$3.00"]);
			expect(rateRows("claude-sonnet-4")[0]).toEqual(["Input", "$2.50"]);
			expect(source("claude-sonnet-4")).toContain("claude-sonnet-4-20250514");
			expect(source("claude-sonnet-4")).toMatch(/list price/);
			expect(source("claude-sonnet-4-5")).not.toMatch(/list price/);
		});

		it("a family shows a version without a rate as having none, beside the version that has them", () => {
			open("Claude Sonnet", SONNETS, WINDOW, () => {}, [
				card("claude-sonnet-4-5"),
				card("claude-sonnet-4", { rates: null, tableKey: null }),
			]);
			expect(rateRows("claude-sonnet-4-5")[0]).toEqual(["Input", "$3.00"]);
			const none = within(ratesBlock()).getByRole("heading", {
				name: "claude-sonnet-4",
			}).parentElement;
			expect(none?.textContent).toContain("No published rate");
			expect(none?.textContent).toContain("p/claude-sonnet-4");
		});

		it("follows the cards it is given: a refresh that changed the rates changes the block", () => {
			const view = open("claude-opus-4-1", [OPUS]);
			expect(rateRows("claude-opus-4-1")[0]).toEqual(["Input", "$5.00"]);
			view.rerender(
				<ModelDetail
					title="claude-opus-4-1"
					rows={rowsOf(WINDOW, OPUS)}
					days={WINDOW}
					rates={[card("claude-opus-4-1", { overridden: true })]}
					pricedTokens={[]}
					labelFor={labelFor}
					families={familiesOf(WINDOW)}
					onSwitch={() => {}}
					onClose={() => {}}
				/>,
			);
			expect(rateRows("claude-opus-4-1")[0]).toEqual(["Input", "$3.00"]);
			expect(sourceNote()).toMatch(/price-overrides\.json/);
		});

		describe("would fail if faked: each block shows only its own model's card", () => {
			it("one model id under two providers shows only the opened provider's rates", () => {
				const both = [
					bucket("2026-09-01", [
						totals("m", [4.5, 1_100_000, 1]),
						totals("m", [10, 1_100_000, 1], { provider: "q" }),
					]),
				];
				const rates = [
					card("m"),
					card("m", {
						provider: "q",
						rates: {
							input: 7,
							output: 27,
							cacheRead: 0.7,
							cacheWrite: 8.75,
							reasoning: null,
						},
					}),
				];
				open("m", ["p/m"], both, () => {}, rates);
				// The window has two models called m, so the label names the provider.
				expect(rateRows("p/m")[0]).toEqual(["Input", "$3.00"]);
				expect(within(dialog()).getAllByRole("table")).toHaveLength(1);
				expect(ratesBlock().textContent).not.toContain("$7.00");
			});

			it("two models in one window show different blocks, each its own", () => {
				const two = [
					bucket("2026-09-01", [
						totals("m", [4.5, 1_100_000, 1]),
						totals("n", [10, 1_100_000, 1]),
					]),
				];
				const rates = [
					card("m"),
					card("n", {
						rates: {
							input: 7,
							output: 27,
							cacheRead: 0.7,
							cacheWrite: 8.75,
							reasoning: null,
						},
					}),
				];
				const view = open("m", ["p/m"], two, () => {}, rates);
				expect(rateRows("m")[0]).toEqual(["Input", "$3.00"]);
				view.rerender(
					<ModelDetail
						title="n"
						rows={rowsOf(two, "p/n")}
						days={two}
						rates={rates}
						pricedTokens={[]}
						labelFor={modelLabeler(two)}
						families={familiesOf(two)}
						onSwitch={() => {}}
						onClose={() => {}}
					/>,
				);
				expect(rateRows("n")).toEqual([
					["Input", "$7.00"],
					["Cache read", "$0.70"],
					["Cache write", "$8.75"],
					["Output", "$27.00"],
					["Reasoning", "billed as output"],
				]);
				expect(
					within(dialog()).queryByRole("table", { name: /^Rates for m,/ }),
				).toBeNull();
			});
		});
	});

	describe("Find a model (myusage-gow.57)", () => {
		const field = () =>
			within(dialog()).getByLabelText("Find a model") as HTMLInputElement;
		const type = (text: string) => {
			field().focus();
			fireEvent.change(field(), { target: { value: text } });
		};
		const list = () =>
			within(dialog()).queryByRole("list", { name: "Matching models" });
		/** The buttons of the match list, by name, in the order they are listed. */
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
		const noMatchMessage = () =>
			within(dialog()).queryByText("No model matches");

		it("has a field with a visible label 'Find a model', under the heading", () => {
			open("claude-opus-4-1", [OPUS]);
			const label = within(dialog()).getByText("Find a model");
			expect(label.tagName).toBe("LABEL");
			expect(field().tagName).toBe("INPUT");
			expect(field().value).toBe("");
			const heading = within(dialog()).getByRole("heading", { level: 3 });
			expect(
				heading.compareDocumentPosition(field()) &
					Node.DOCUMENT_POSITION_FOLLOWING,
			).toBeTruthy();
		});

		it("is in a family's drawer too", () => {
			open("Claude Sonnet", SONNETS);
			expect(field().value).toBe("");
		});

		it("lists nothing, and says nothing, while the field is empty", () => {
			open("claude-opus-4-1", [OPUS]);
			expect(field().value).toBe("");
			expect(list()).toBeNull();
			expect(matches()).toEqual([]);
			expect(noMatchMessage()).toBeNull();
		});

		it("lists the matches as buttons in a list named for assistive technology, in the table's order: by cost, a family ahead of its versions", () => {
			open("claude-opus-4-1", [OPUS]);
			type("claude");
			expect(matches()).toEqual([
				"claude-opus-4-1",
				"claude-haiku-4-5",
				"Claude Sonnet",
				"claude-sonnet-4",
				"claude-sonnet-4-5",
			]);
			expect(
				within(dialog()).getByRole("list", { name: "Matching models" }),
			).toBeTruthy();
			expect(
				within(list() as HTMLElement).getAllByRole("listitem"),
			).toHaveLength(5);
		});

		it("narrows as more is typed, and empties when the field is cleared", () => {
			open("claude-opus-4-1", [OPUS]);
			type("claude");
			expect(matches()).toHaveLength(5);
			type("sonnet");
			expect(matches()).toEqual([
				"Claude Sonnet",
				"claude-sonnet-4",
				"claude-sonnet-4-5",
			]);
			type("sonnet 4 5");
			expect(matches()).toEqual(["claude-sonnet-4-5"]);
			type("");
			expect(matches()).toEqual([]);
			expect(noMatchMessage()).toBeNull();
		});

		it("reads 'No model matches' when nothing does, and not otherwise", () => {
			open("claude-opus-4-1", [OPUS]);
			type("llama");
			expect(noMatchMessage()).toBeTruthy();
			expect(matches()).toEqual([]);
			type("opus llama");
			expect(noMatchMessage()).toBeTruthy();
			type("opus");
			expect(noMatchMessage()).toBeNull();
			type("");
			expect(noMatchMessage()).toBeNull();
		});

		it("searches only model ids and family names: not a cost, a token count, a date or a rate", () => {
			open("claude-opus-4-1", [OPUS]);
			// 7, 700 and 7.00 are the open model's own figures, 850 and 6.50 the haiku's.
			for (const text of [
				"7",
				"700",
				"850",
				"7.00",
				"6.50",
				"2026-08-30",
				"Input",
				"Cost",
				"responses",
			]) {
				type(text);
				expect(matches(), text).toEqual([]);
				expect(noMatchMessage(), text).toBeTruthy();
			}
		});

		it("reads nothing, and not 'No model matches', for text that is only separators", () => {
			open("claude-opus-4-1", [OPUS]);
			for (const text of [" ", "-", " - . _ : / "]) {
				type(text);
				expect(field().value).toBe(text);
				expect(list(), text).toBeNull();
				expect(noMatchMessage(), text).toBeNull();
			}
		});

		it("lists the new window's models when the window changes while the field holds text", () => {
			const later = [
				bucket("2026-09-10", [
					totals("claude-opus-4-8", [4, 400, 2]),
					totals("claude-opus-4-7", [2, 200, 1]),
				]),
			];
			const view = open("claude-opus-4-1", [OPUS]);
			type("opus");
			expect(matches()).toEqual(["claude-opus-4-1"]);
			view.rerender(
				<ModelDetail
					title="claude-opus-4-1"
					rows={rowsOf(WINDOW, OPUS)}
					days={later}
					rates={RATES}
					pricedTokens={[]}
					labelFor={modelLabeler(later)}
					families={familiesOf(later)}
					onSwitch={() => {}}
					onClose={() => {}}
				/>,
			);
			expect(field().value).toBe("opus");
			expect(matches()).toEqual([
				"Claude Opus",
				"claude-opus-4-8",
				"claude-opus-4-7",
			]);
		});

		it("typing does not close the drawer or change what it shows", () => {
			const onClose = vi.fn();
			open("claude-opus-4-1", [OPUS], WINDOW, onClose);
			type("haiku");
			expect(onClose).not.toHaveBeenCalled();
			expect(dialog().getAttribute("aria-label")).toBe("Model claude-opus-4-1");
			expect(stat("Cost")).toBe("$7.00");
		});

		describe("pressing a match", () => {
			const press: [string, (el: HTMLElement) => void][] = [
				["a click", (el) => fireEvent.click(el)],
				["Enter", (el) => pressMatchKey(el, "Enter")],
				["Space", (el) => pressMatchKey(el, " ")],
			];

			it.each(press)(
				"%s asks for that model, by its key, once, and clears the field",
				(_name, activate) => {
					const onSwitch = vi.fn();
					open("claude-opus-4-1", [OPUS], WINDOW, () => {}, RATES, onSwitch);
					type("haiku");
					activate(match("claude-haiku-4-5"));
					expect(onSwitch).toHaveBeenCalledTimes(1);
					expect(onSwitch).toHaveBeenCalledWith("p/claude-haiku-4-5");
					expect(field().value).toBe("");
					expect(matches()).toEqual([]);
					expect(noMatchMessage()).toBeNull();
				},
			);

			it.each(press)(
				"%s on a family asks for it by its name",
				(_name, activate) => {
					const onSwitch = vi.fn();
					open("claude-opus-4-1", [OPUS], WINDOW, () => {}, RATES, onSwitch);
					type("sonnet");
					activate(match("Claude Sonnet"));
					expect(onSwitch).toHaveBeenCalledTimes(1);
					expect(onSwitch).toHaveBeenCalledWith("Claude Sonnet");
					expect(field().value).toBe("");
				},
			);

			it("asks for a version of a family by its own key", () => {
				const onSwitch = vi.fn();
				open("claude-opus-4-1", [OPUS], WINDOW, () => {}, RATES, onSwitch);
				type("sonnet 4 5");
				fireEvent.click(match("claude-sonnet-4-5"));
				expect(onSwitch).toHaveBeenCalledWith("p/claude-sonnet-4-5");
			});

			it("clears the field when the match is the model already open, and keeps focus in the field", () => {
				const onSwitch = vi.fn();
				open("claude-opus-4-1", [OPUS], WINDOW, () => {}, RATES, onSwitch);
				type("opus");
				const button = match("claude-opus-4-1");
				button.focus();
				fireEvent.click(button);
				expect(onSwitch).toHaveBeenCalledTimes(1);
				expect(onSwitch).toHaveBeenCalledWith("p/claude-opus-4-1");
				expect(field().value).toBe("");
				expect(matches()).toEqual([]);
				// The match's button went with the list: focus is not left on the body.
				expect(button.isConnected).toBe(false);
				expect(document.activeElement).toBe(field());
			});

			it("does not ask for anything before a match is pressed", () => {
				const onSwitch = vi.fn();
				open("claude-opus-4-1", [OPUS], WINDOW, () => {}, RATES, onSwitch);
				type("haiku");
				fireEvent.keyDown(field(), { key: "Enter" });
				expect(onSwitch).not.toHaveBeenCalled();
			});
		});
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

		it("axe finds no violation with the Rates block on show: a table, a rate with none, an override and no rate at all", async () => {
			open("Claude Sonnet", SONNETS, WINDOW, () => {}, [
				card("claude-sonnet-4-5", {
					rates: {
						input: 3,
						output: 15,
						cacheRead: null,
						cacheWrite: null,
						reasoning: 20,
					},
					overridden: true,
				}),
				card("claude-sonnet-4", { rates: null, tableKey: null }),
			]);
			expect(
				within(dialog()).getByRole("table", {
					name: /^Rates for claude-sonnet-4-5/,
				}),
			).toBeTruthy();
			await expectNoAxeViolations(document.body);
		});

		it("axe finds no violation with matches listed, with a family among them, and with 'No model matches'", async () => {
			open("claude-opus-4-1", [OPUS]);
			const field = within(dialog()).getByLabelText("Find a model");
			fireEvent.change(field, { target: { value: "claude" } });
			expect(
				within(dialog()).getByRole("list", { name: "Matching models" }),
			).toBeTruthy();
			await expectNoAxeViolations(document.body);
			fireEvent.change(field, { target: { value: "llama" } });
			expect(within(dialog()).getByText("No model matches")).toBeTruthy();
			await expectNoAxeViolations(document.body);
		});

		it("axe finds no violation with matches listed in a family's drawer, versions listed", async () => {
			open("Claude Sonnet", SONNETS);
			fireEvent.change(within(dialog()).getByLabelText("Find a model"), {
				target: { value: "sonnet" },
			});
			expect(
				within(dialog()).getByRole("list", { name: "Matching models" }),
			).toBeTruthy();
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
					rates={RATES}
					pricedTokens={[]}
					labelFor={labelFor}
					windowLabel="Last 5 days"
					previous={[]}
					previousDays={5}
					sameTimeOfDay={false}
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

// Where the model's cost goes (myusage-gow.52): the same parts the By Model table's bar draws, in
// dollars and percent, from the model's own rates.
describe("ModelDetail: where the cost goes", () => {
	const M = 1_000_000;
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
	// At the RATES above: opus input $5 and output $25 a million, so $5.00 and $2.00 in all,
	// the $7.00 the drawer's own figure says.
	const TOKENS = [
		priced("claude-opus-4-1", { input: M, output: 80_000 }),
		// Sonnet 4.5 at $3 and $15, Sonnet 4 at $2.50 and $12: $3.00 + $1.50, and $2.50.
		priced("claude-sonnet-4-5", { input: M, output: 100_000 }),
		priced("claude-sonnet-4", { input: M }),
	];
	const list = () =>
		within(dialog()).getByRole("list", { name: "Where the cost goes" });
	/** Each part as its name, its dollars and its percent. */
	const parts = () =>
		within(list())
			.getAllByRole("listitem")
			.map((li) => [...li.children].map((c) => c.textContent));

	it("lists each part in dollars and percent, largest first, under a heading", () => {
		open(
			"claude-opus-4-1",
			[OPUS],
			WINDOW,
			() => {},
			RATES,
			() => {},
			TOKENS,
		);
		expect(
			within(dialog())
				.getAllByRole("heading", { level: 4 })
				.map((h) => h.textContent),
		).toContain("Where the cost goes");
		expect(parts()).toEqual([
			["input", "$5.00", "71.4%"],
			["output", "$2.00", "28.6%"],
		]);
		expect(stat("Cost")).toBe("$7.00");
	});

	it("lists only the parts that cost something", () => {
		open(
			"claude-opus-4-1",
			[OPUS],
			WINDOW,
			() => {},
			RATES,
			() => {},
			[priced("claude-opus-4-1", { cacheRead: M })],
		);
		expect(parts()).toEqual([["cache read", "$0.50", "100.0%"]]);
	});

	it("a family's parts are its versions' added up", () => {
		open(
			"Claude Sonnet",
			SONNETS,
			WINDOW,
			() => {},
			RATES,
			() => {},
			TOKENS,
		);
		// Input $5.50 and output $1.50 of $7.00.
		expect(parts()).toEqual([
			["input", "$5.50", "78.6%"],
			["output", "$1.50", "21.4%"],
		]);
	});

	it("says there is nothing to split for a model with no cost", () => {
		open(
			"claude-haiku-4-5",
			[HAIKU],
			WINDOW,
			() => {},
			RATES,
			() => {},
			[priced("claude-haiku-4-5", {})],
		);
		expect(
			within(dialog()).queryByRole("list", { name: "Where the cost goes" }),
		).toBeNull();
		expect(within(dialog()).getByText(/nothing to split/i)).toBeTruthy();
		expect(
			within(dialog())
				.getAllByRole("heading", { level: 4 })
				.map((h) => h.textContent),
		).toContain("Where the cost goes");
	});

	it("says it too for a model with no rates, as the data route sends it: all its tokens zero", () => {
		open(
			"claude-haiku-4-5",
			[HAIKU],
			WINDOW,
			() => {},
			[card("claude-haiku-4-5", { rates: null, tableKey: null })],
			() => {},
			[priced("claude-haiku-4-5", {})],
		);
		expect(within(dialog()).getByText(/nothing to split/i)).toBeTruthy();
	});

	it("would fail if faked: two models with the same tokens read differently at their own rates", () => {
		const same = { cacheRead: M, output: 100_000 };
		const cards = [
			card("claude-opus-4-1", {
				rates: {
					input: 0,
					output: 15,
					cacheRead: 0.3,
					cacheWrite: null,
					reasoning: null,
				},
			}),
			card("claude-haiku-4-5", {
				rates: {
					input: 0,
					output: 10,
					cacheRead: 0.125,
					cacheWrite: null,
					reasoning: null,
				},
			}),
		];
		const tokens = [
			priced("claude-opus-4-1", same),
			priced("claude-haiku-4-5", same),
		];
		open(
			"claude-opus-4-1",
			[OPUS],
			WINDOW,
			() => {},
			cards,
			() => {},
			tokens,
		);
		expect(parts()).toEqual([
			["output", "$1.50", "83.3%"],
			["cache read", "$0.30", "16.7%"],
		]);
		cleanup();
		open(
			"claude-haiku-4-5",
			[HAIKU],
			WINDOW,
			() => {},
			cards,
			() => {},
			tokens,
		);
		expect(parts()).toEqual([
			["output", "$1.00", "88.9%"],
			["cache read", "$0.13", "11.1%"],
		]);
	});

	it("has no accessibility violations with the list and without it", async () => {
		open(
			"claude-opus-4-1",
			[OPUS],
			WINDOW,
			() => {},
			RATES,
			() => {},
			TOKENS,
		);
		await expectNoAxeViolations(dialog());
		cleanup();
		open("claude-haiku-4-5", [HAIKU]);
		await expectNoAxeViolations(dialog());
	});
});

describe("ModelDetail: large dollar amounts in the chart", () => {
	const BIG: DayBucket[] = [
		bucket("2026-09-01", [totals("claude-opus-4-1", [123_456.78, 100, 1])]),
		bucket("2026-09-02", [totals("claude-opus-4-1", [12_345.68, 50, 1])]),
	];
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

	it("in Cost mode, the axis is the shared money width, 84 px or more", () => {
		const { container } = open("claude-opus-4-1", [OPUS], BIG);
		expect(axisWidth(container)).toBe(MONEY_AXIS_WIDTH);
		expect(axisWidth(container)).toBeGreaterThanOrEqual(84);
	});

	it("in Cost mode, the axis prints dollars with thousands separators", () => {
		const { container } = open("claude-opus-4-1", [OPUS], BIG);
		const texts = ticks(container);
		expect(texts.length).toBeGreaterThan(2);
		for (const text of texts) {
			expect(text).toMatch(/^\$\d{1,3}(,\d{3})*\.\d{2}$/);
		}
		expect(texts.some((text) => text.includes(","))).toBe(true);
	});

	it("names the large figures with separators in the chart's text alternative", () => {
		open("claude-opus-4-1", [OPUS], BIG);
		expect(chart().getAttribute("aria-label")).toContain("$135,802.46");
		expect(chart().getAttribute("aria-label")).toContain("$123,456.78");
	});
});
