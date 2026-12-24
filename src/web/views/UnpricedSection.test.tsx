// @vitest-environment jsdom
import { cleanup, render, screen, within } from "@testing-library/react";
import { afterEach, describe, expect, it } from "vitest";
import type { UnpricedModel } from "../../usage-payload";
import { UnpricedSection } from "./UnpricedSection";

afterEach(cleanup);

const bareId = (key: string) => key.slice(key.indexOf("/") + 1);

const renderSection = (
	models: UnpricedModel[],
	labelFor: (key: string) => string = bareId,
) => render(<UnpricedSection models={models} labelFor={labelFor} />);

describe("UnpricedSection", () => {
	it("lists each unpriced model with its token total, in the order given", () => {
		renderSection([
			{ provider: "gw", model: "mid-model", tokens: 9_000 },
			{ provider: "gw", model: "zeta-model", tokens: 420 },
			{ provider: "gw", model: "alpha-model", tokens: 1_500_000 },
		]);
		expect(screen.getByRole("heading", { name: "Needs pricing" })).toBeTruthy();
		const rows = screen.getAllByRole("row").slice(1);
		expect(
			rows.map((row) =>
				within(row)
					.getAllByRole("cell")
					.map((cell) => cell.textContent),
			),
		).toEqual([
			["mid-model", "9.0k"],
			["zeta-model", "420"],
			["alpha-model", "1.50M"],
		]);
	});

	it("says their cost is not counted, so a missing price is not read as zero spend", () => {
		renderSection([{ provider: "gw", model: "m", tokens: 10 }]);
		const note = screen.getByText(/cost is not counted/);
		expect(note.textContent).toContain("no published rate");
		expect(note.textContent).toContain("$0");
	});

	it("names each model through the page's labeler, so a clashing id shows its provider", () => {
		renderSection(
			[
				{ provider: "a", model: "dup", tokens: 5 },
				{ provider: "b", model: "dup", tokens: 4 },
			],
			(key) => key,
		);
		expect(screen.getByText("a/dup")).toBeTruthy();
		expect(screen.getByText("b/dup")).toBeTruthy();
	});

	it("with nothing unpriced, says every model has a price and shows no table", () => {
		renderSection([]);
		expect(screen.getByRole("heading", { name: "Needs pricing" })).toBeTruthy();
		expect(
			screen.getByText("Every model in this window has a published price."),
		).toBeTruthy();
		expect(screen.queryByRole("table")).toBeNull();
		expect(screen.queryByText(/cost is not counted/)).toBeNull();
	});

	it("is the section the nav's anchor points at", () => {
		renderSection([]);
		expect(
			screen.getByRole("region", { name: "Needs pricing" }).getAttribute("id"),
		).toBe("needs-pricing");
	});
});
