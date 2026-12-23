// @vitest-environment jsdom
import { cleanup, render, screen, within } from "@testing-library/react";
import { afterEach, describe, expect, it } from "vitest";
import type { PeriodTotals } from "../../usage-payload";
import { UsageKpis } from "./UsageKpis";

afterEach(cleanup);

const NOTHING: PeriodTotals = { notionalCost: 0, tokens: 0, responses: 0 };

function renderKpis(totals: PeriodTotals, previous: PeriodTotals) {
	render(
		<UsageKpis
			totals={totals}
			previous={previous}
			previousDays={30}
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

	it("marks a rise in cost as the thing to notice, and a rise in anything else as nothing special", () => {
		renderKpis(
			{ notionalCost: 20, tokens: 2_000, responses: 200 },
			{ notionalCost: 10, tokens: 1_000, responses: 100 },
		);
		const toneOf = (name: string) =>
			within(tile(name)).getByRole("img").getAttribute("data-tone");
		expect(toneOf("Notional Cost")).toBe("alert");
		expect(toneOf("Responses")).toBe("neutral");
		expect(toneOf("Total Tokens")).toBe("neutral");
	});

	it("marks a fall in cost as good", () => {
		renderKpis(
			{ notionalCost: 5, tokens: 1, responses: 1 },
			{ notionalCost: 10, tokens: 1, responses: 1 },
		);
		expect(
			within(tile("Notional Cost")).getByRole("img").getAttribute("data-tone"),
		).toBe("good");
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
});
