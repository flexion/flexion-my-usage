// @vitest-environment jsdom
import { cleanup, render, screen, within } from "@testing-library/react";
import { afterEach, describe, expect, it } from "vitest";
import type { PeriodTotals } from "../../usage-payload";
import { UsageKpis } from "./UsageKpis";

afterEach(cleanup);

const NOTHING: PeriodTotals = { notionalCost: 0, tokens: 0, responses: 0 };

function renderKpis(
	totals: PeriodTotals,
	previous: PeriodTotals,
	planMonthlyPrice: number | null = null,
	days = 30,
) {
	render(
		<UsageKpis
			totals={totals}
			previous={previous}
			previousDays={days}
			planMonthlyPrice={planMonthlyPrice}
			windowLabel="Last 30 days"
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
