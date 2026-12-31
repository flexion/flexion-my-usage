// @vitest-environment jsdom
import { cleanup, render, screen, within } from "@testing-library/react";
import { afterEach, describe, expect, it } from "vitest";
import type { PeriodTotals } from "../../usage-payload";
import { expectNoAxeViolations } from "../a11y.fixtures.js";
import { type MonthProjection, monthProjection } from "../lib/projection";
import { evenCosts, monthDays } from "../lib/projection.fixtures.js";
import { UsageKpis } from "./UsageKpis";

afterEach(cleanup);

const NOTHING: PeriodTotals = { notionalCost: 0, tokens: 0, responses: 0 };

function renderKpis(
	totals: PeriodTotals,
	previous: PeriodTotals,
	planMonthlyPrice: number | null = null,
	days = 30,
	projection: MonthProjection | null = null,
	reach: {
		projectionIncomplete?: boolean;
		coverageNote?: string | null;
		sameTimeOfDay?: boolean;
	} = {},
) {
	render(
		<UsageKpis
			totals={totals}
			previous={previous}
			previousDays={days}
			sameTimeOfDay={reach.sameTimeOfDay ?? false}
			planMonthlyPrice={planMonthlyPrice}
			windowLabel="Last 30 days"
			projection={projection}
			projectionIncomplete={reach.projectionIncomplete ?? false}
			coverageNote={reach.coverageNote ?? null}
		/>,
	);
}

const tile = (name: string) => screen.getByRole("region", { name });

it("shows notional cost (accented), responses and tokens for the window", () => {
	renderKpis(
		{ notionalCost: 12.5, tokens: 3_400_000, responses: 1_234 },
		NOTHING,
	);
	const cost = tile("Notional Cost");
	expect(within(cost).getByText("$12.50")).toBeTruthy();
	expect(
		within(cost).getByText("Last 30 days · tokens x published rates"),
	).toBeTruthy();
	const responses = tile("Responses");
	expect(within(responses).getByText("1,234")).toBeTruthy();
	expect(within(responses).getByText("Last 30 days")).toBeTruthy();
	const tokens = tile("Total Tokens");
	expect(within(tokens).getByText("3.40M")).toBeTruthy();
	// Only the headline tile carries the accent stripe.
	expect(cost.children).toHaveLength(5);
	expect(responses.children).toHaveLength(4);
});

describe("change against the previous window", () => {
	it("shows each tile's change, named against the previous window of the same length", () => {
		renderKpis(
			{ notionalCost: 15, tokens: 500, responses: 80 },
			{ notionalCost: 10, tokens: 1_000, responses: 80 },
		);
		const cost = within(tile("Notional Cost")).getByRole("img");
		expect(cost.textContent).toBe("▲ 50% vs previous 30 days");
		expect(cost.getAttribute("aria-label")).toBe(
			"up 50% versus the previous 30 days",
		);
		expect(within(tile("Total Tokens")).getByRole("img").textContent).toBe(
			"▼ 50% vs previous 30 days",
		);
		expect(within(tile("Responses")).getByRole("img").textContent).toBe(
			"● flat vs previous 30 days",
		);
	});

	it("for Today names yesterday by the same time, on all three tiles, in the text and the spoken label", () => {
		renderKpis(
			{ notionalCost: 3, tokens: 500, responses: 80 },
			{ notionalCost: 2, tokens: 1_000, responses: 80 },
			null,
			1,
			null,
			{ sameTimeOfDay: true },
		);
		const badge = (name: string) => within(tile(name)).getByRole("img");
		expect(badge("Notional Cost").textContent).toBe(
			"▲ 50% vs yesterday by the same time",
		);
		expect(badge("Notional Cost").getAttribute("aria-label")).toBe(
			"up 50% versus yesterday by the same time",
		);
		expect(badge("Total Tokens").textContent).toBe(
			"▼ 50% vs yesterday by the same time",
		);
		expect(badge("Total Tokens").getAttribute("aria-label")).toBe(
			"down 50% versus yesterday by the same time",
		);
		expect(badge("Responses").textContent).toBe(
			"● flat vs yesterday by the same time",
		);
		expect(badge("Responses").getAttribute("aria-label")).toBe(
			"flat versus yesterday by the same time",
		);
	});

	it("for one day that is not Today, still says the previous day", () => {
		renderKpis(
			{ notionalCost: 15, tokens: 500, responses: 80 },
			{ notionalCost: 10, tokens: 1_000, responses: 80 },
			null,
			1,
			null,
			{ sameTimeOfDay: false },
		);
		expect(within(tile("Notional Cost")).getByRole("img").textContent).toBe(
			"▲ 50% vs previous day",
		);
	});

	const colorOf = (name: string) =>
		(within(tile(name)).getByRole("img") as HTMLElement).style.color;

	it("marks a rise in cost as the thing to notice, and a rise in anything else as nothing special", () => {
		renderKpis(
			{ notionalCost: 20, tokens: 2_000, responses: 200 },
			{ notionalCost: 10, tokens: 1_000, responses: 100 },
		);
		expect(colorOf("Notional Cost")).toBe("var(--color-warning)");
		expect(
			(within(tile("Notional Cost")).getByRole("img") as HTMLElement).style
				.fontWeight,
		).toBe("700");
		expect(colorOf("Responses")).toBe("var(--color-text-muted)");
		expect(colorOf("Total Tokens")).toBe("var(--color-text-muted)");
	});

	it("marks a fall in cost as good, in the success colour rather than the alert one", () => {
		renderKpis(
			{ notionalCost: 5, tokens: 1, responses: 1 },
			{ notionalCost: 10, tokens: 1, responses: 1 },
		);
		expect(colorOf("Notional Cost")).toBe("var(--color-success)");
		expect(colorOf("Notional Cost")).not.toBe("var(--color-warning)");
	});

	it("does not call a fall in responses or tokens good", () => {
		renderKpis(
			{ notionalCost: 10, tokens: 1, responses: 1 },
			{ notionalCost: 10, tokens: 100, responses: 100 },
		);
		expect(colorOf("Responses")).toBe("var(--color-text-muted)");
		expect(colorOf("Total Tokens")).toBe("var(--color-text-muted)");
	});

	it("says new, not a percentage, when the previous window was empty", () => {
		renderKpis({ notionalCost: 3, tokens: 100, responses: 4 }, NOTHING);
		expect(within(tile("Notional Cost")).getByRole("img").textContent).toBe(
			"● new vs previous 30 days",
		);
		expect(within(tile("Responses")).getByRole("img").textContent).toBe(
			"● new vs previous 30 days",
		);
	});

	it("shows no badge when both windows are empty", () => {
		renderKpis(NOTHING, NOTHING);
		expect(screen.queryByRole("img")).toBeNull();
	});

	it("reads a sub-cent swing in cost as flat, not as a jump from nothing", () => {
		renderKpis(
			{ notionalCost: 0.004, tokens: 0, responses: 0 },
			{ notionalCost: 0, tokens: 0, responses: 0 },
		);
		expect(within(tile("Notional Cost")).getByRole("img").textContent).toBe(
			"● flat vs previous 30 days",
		);
	});

	it("still badges a one-cent change in cost", () => {
		renderKpis(
			{ notionalCost: 0.02, tokens: 0, responses: 0 },
			{ notionalCost: 0.01, tokens: 0, responses: 0 },
		);
		expect(within(tile("Notional Cost")).getByRole("img").textContent).toBe(
			"▲ 100% vs previous 30 days",
		);
	});
});

describe("plan value", () => {
	it("has no tile when no price was entered", () => {
		renderKpis({ notionalCost: 84, tokens: 1, responses: 1 }, NOTHING);
		expect(screen.queryByRole("region", { name: "Plan Value" })).toBeNull();
		expect(screen.getAllByRole("region")).toHaveLength(3);
	});

	it("shows the window's cost as a multiple of the monthly price", () => {
		renderKpis({ notionalCost: 84, tokens: 1, responses: 1 }, NOTHING, 20);
		const plan = tile("Plan Value");
		expect(within(plan).getByText("4.2x")).toBeTruthy();
		expect(
			within(plan).getByText("Last 30 days · against $20.00 of plan, prorated"),
		).toBeTruthy();
		expect(screen.getAllByRole("region")).toHaveLength(4);
	});

	it("prorates the price to the window's length", () => {
		renderKpis({ notionalCost: 14, tokens: 1, responses: 1 }, NOTHING, 30, 7);
		const plan = tile("Plan Value");
		expect(within(plan).getByText("2.0x")).toBeTruthy();
		expect(within(plan).getByText(/against \$7\.00 of plan/)).toBeTruthy();
	});
});

describe("month-to-date projection", () => {
	const projectionOf = (year: number, month: number, costs: number[]) =>
		monthProjection("mtd", monthDays(year, month, costs));
	const line = () => screen.getByText(/on pace for/);

	it("reads like '$412.10 so far (18 of 31 days, today included) - on pace for $709.73 this month, 13 days left'", () => {
		// July 2026, 31 days: seventeen days at $20 and one at $72.10 make $412.10 so far.
		// 412.10 / 18 x 31 = 709.73 (to the cent).
		renderKpis(
			{ notionalCost: 412.1, tokens: 1, responses: 1 },
			NOTHING,
			null,
			18,
			projectionOf(2026, 7, [...evenCosts(17, 20), 72.1]),
		);
		expect(line().textContent).toBe(
			"$412.10 so far (18 of 31 days, today included) - on pace for $709.73 this month, 13 days left",
		);
	});

	it("sits under the KPI row, after every tile", () => {
		renderKpis(
			{ notionalCost: 100, tokens: 1, responses: 1 },
			NOTHING,
			null,
			10,
			projectionOf(2026, 9, evenCosts(10, 10)),
		);
		const lastTile = tile("Total Tokens");
		expect(
			lastTile.compareDocumentPosition(line()) &
				Node.DOCUMENT_POSITION_FOLLOWING,
		).toBeTruthy();
		expect(lastTile.contains(line())).toBe(false);
		// Not a flex item beside the tiles either: it sits outside the row of tiles.
		const row = lastTile.parentElement as HTMLElement;
		expect(row.style.display).toBe("flex");
		expect(row.contains(line())).toBe(false);
	});

	it("is plain text: no live region announces it, and it is not a tile", () => {
		renderKpis(
			{ notionalCost: 100, tokens: 1, responses: 1 },
			NOTHING,
			null,
			10,
			projectionOf(2026, 9, evenCosts(10, 10)),
		);
		expect(line().closest("[aria-live]")).toBeNull();
		expect(
			line().closest("[role=status], [role=alert], [role=log]"),
		).toBeNull();
		const withLine = screen.getAllByRole("region").length;
		cleanup();
		renderKpis({ notionalCost: 100, tokens: 1, responses: 1 }, NOTHING);
		expect(screen.getAllByRole("region")).toHaveLength(withLine);
	});

	it("says 0 days left, with the projection equal to the cost so far, on the last day of the month", () => {
		// September, 30 days at $4 = $120 so far; 120 / 30 x 30 = 120.
		renderKpis(
			{ notionalCost: 120, tokens: 1, responses: 1 },
			NOTHING,
			null,
			30,
			projectionOf(2026, 9, evenCosts(30, 4)),
		);
		expect(line().textContent).toBe(
			"$120.00 so far (30 of 30 days, today included) - on pace for $120.00 this month, 0 days left",
		);
	});

	it("says 1 day left, not 1 days, the day before the month ends", () => {
		// September, 29 days at $2 = $58 so far; 58 / 29 x 30 = 60.
		renderKpis(
			{ notionalCost: 58, tokens: 1, responses: 1 },
			NOTHING,
			null,
			29,
			projectionOf(2026, 9, evenCosts(29, 2)),
		);
		expect(line().textContent).toBe(
			"$58.00 so far (29 of 30 days, today included) - on pace for $60.00 this month, 1 day left",
		);
	});

	it("shows no line for a 30-day window, which has no projection", () => {
		renderKpis(
			{ notionalCost: 100, tokens: 1, responses: 1 },
			NOTHING,
			null,
			30,
			monthProjection("30d", monthDays(2026, 9, evenCosts(10, 10))),
		);
		expect(screen.queryByText(/on pace for/)).toBeNull();
		expect(screen.queryByText(/so far/)).toBeNull();
	});

	it("reads $62.63 on the last day of a month costing $62.625, not a cent short", () => {
		renderKpis(
			{ notionalCost: 62.625, tokens: 1, responses: 1 },
			NOTHING,
			null,
			31,
			projectionOf(2026, 12, [...evenCosts(30, 2), 2.625]),
		);
		expect(line().textContent).toBe(
			"$62.63 so far (31 of 31 days, today included) - on pace for $62.63 this month, 0 days left",
		);
	});

	it("has no axe violation with the line on the page", async () => {
		const view = render(
			<UsageKpis
				totals={{ notionalCost: 100, tokens: 1, responses: 1 }}
				previous={NOTHING}
				previousDays={10}
				sameTimeOfDay={false}
				planMonthlyPrice={null}
				windowLabel="Month to date"
				projection={projectionOf(2026, 9, evenCosts(10, 10))}
				projectionIncomplete={false}
				coverageNote={null}
			/>,
		);
		expect(screen.getByText(/on pace for/)).toBeTruthy();
		await expectNoAxeViolations(view.container);
	});
});

describe("how far back the session files reach (myusage-gow.72)", () => {
	const NOTE =
		"Claude Code session files on this machine go back to 2026-12-14. Earlier days can be missing its usage, so totals and comparisons that reach past it are incomplete.";
	const INCOMPLETE =
		"The month's early days are incomplete, so there is no projection for this month.";
	const projection = monthProjection(
		"mtd",
		monthDays(2026, 9, evenCosts(10, 10)),
	);
	const totals = { notionalCost: 100, tokens: 1, responses: 1 };

	it("puts the note under the tiles as plain text, with no live region", () => {
		renderKpis(totals, NOTHING, null, 30, null, { coverageNote: NOTE });
		const note = screen.getByRole("note");
		expect(note.textContent).toBe(NOTE);
		expect(note.closest("[aria-live]")).toBeNull();
		expect(note.closest("[role=status], [role=alert], [role=log]")).toBeNull();
		const lastTile = tile("Total Tokens");
		expect(
			lastTile.compareDocumentPosition(note) & Node.DOCUMENT_POSITION_FOLLOWING,
		).toBeTruthy();
		expect(lastTile.parentElement?.contains(note)).toBe(false);
	});

	it("draws no note when there is none", () => {
		renderKpis(totals, NOTHING);
		expect(screen.queryByRole("note")).toBeNull();
	});

	it("replaces the projection line with the sentence, keeping the note after it", () => {
		renderKpis(totals, NOTHING, null, 10, projection, {
			projectionIncomplete: true,
			coverageNote: NOTE,
		});
		expect(screen.queryByText(/on pace for/)).toBeNull();
		expect(screen.queryByText(/so far/)).toBeNull();
		const sentence = screen.getByText(INCOMPLETE);
		expect(sentence.closest("[aria-live]")).toBeNull();
		expect(
			sentence.compareDocumentPosition(screen.getByRole("note")) &
				Node.DOCUMENT_POSITION_FOLLOWING,
		).toBeTruthy();
	});

	it("keeps the projection line when the month is not incomplete, and says no sentence", () => {
		renderKpis(totals, NOTHING, null, 10, projection, {
			projectionIncomplete: false,
		});
		expect(screen.getByText(/on pace for/)).toBeTruthy();
		expect(screen.queryByText(INCOMPLETE)).toBeNull();
	});

	it("says no sentence when there is no projection to replace", () => {
		renderKpis(totals, NOTHING, null, 10, null, { projectionIncomplete: true });
		expect(screen.queryByText(INCOMPLETE)).toBeNull();
	});

	it("has no axe violation with the note and the sentence on the page", async () => {
		const view = render(
			<UsageKpis
				totals={totals}
				previous={NOTHING}
				previousDays={10}
				sameTimeOfDay={false}
				planMonthlyPrice={null}
				windowLabel="Month to date"
				projection={projection}
				projectionIncomplete={true}
				coverageNote={NOTE}
			/>,
		);
		expect(screen.getByRole("note")).toBeTruthy();
		await expectNoAxeViolations(view.container);
	});
});
