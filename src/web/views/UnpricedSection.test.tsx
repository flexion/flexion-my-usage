// @vitest-environment jsdom
import { cleanup, render, screen, within } from "@testing-library/react";
import { afterEach, describe, expect, it } from "vitest";
import type { UnpricedModel } from "../../usage-payload";
import { expectNoAxeViolations } from "../a11y.fixtures.js";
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
		const cells = rows.map((row) => within(row).getAllByRole("cell"));
		expect(cells.map((c) => c[0]?.textContent)).toEqual([
			expect.stringContaining("mid-model"),
			expect.stringContaining("zeta-model"),
			expect.stringContaining("alpha-model"),
		]);
		expect(cells.map((c) => c[c.length - 1]?.textContent)).toEqual([
			"9.0k",
			"420",
			"1.50M",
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
			(key) => `label of ${key}`,
		);
		expect(screen.getByText("label of a/dup")).toBeTruthy();
		expect(screen.getByText("label of b/dup")).toBeTruthy();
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

	describe("pricing them with a price-overrides.json", () => {
		const TWO: UnpricedModel[] = [
			{ provider: "gateway-a", model: "model-one", tokens: 9_000 },
			{ provider: "gateway-b", model: 'team/odd"model-two', tokens: 420 },
		];

		/** The starter's text, whether it is held in a <pre> or a read-only <textarea>. */
		const textOf = (el: HTMLElement) =>
			el instanceof HTMLTextAreaElement ? el.value : el.textContent;
		const starterBlock = () => screen.getByLabelText(/starter/i);

		it("says once that a price-overrides.json beside the cached price table prices them, in USD per million tokens, and points at the README's Price overrides section", () => {
			renderSection(TWO);
			const text = screen.getByRole("region", { name: "Needs pricing" })
				.textContent as string;
			expect(text).toContain("price-overrides.json");
			expect(text).toMatch(/cached price table/i);
			expect(text).toMatch(/USD per million tokens/i);
			expect(text).toContain("README");
			expect(text).toContain("Price overrides");
			expect(text.match(/price-overrides\.json/g)).toHaveLength(1);
		});

		it("shows each row's override key exactly as the file needs it, as selectable text", () => {
			renderSection(TWO);
			const rows = screen.getAllByRole("row").slice(1);
			const keys = ["gateway-a/model-one", 'gateway-b/team/odd"model-two'];
			rows.forEach((row, at) => {
				const key = within(row).getByText(keys[at] as string);
				expect(key.textContent).toBe(keys[at]);
				expect(window.getComputedStyle(key).userSelect).not.toBe("none");
				expect(key.closest("button, input, select")).toBeNull();
			});
		});

		it("holds a labelled, read-only starter block of valid JSON with one entry per unpriced model and null rates", () => {
			renderSection(TWO);
			const block = starterBlock();
			expect(block.getAttribute("contenteditable")).toBeNull();
			if (block instanceof HTMLTextAreaElement) {
				expect(block.readOnly).toBe(true);
			} else {
				expect(block.querySelector("input, textarea")).toBeNull();
			}
			expect(JSON.parse(textOf(block) as string)).toEqual({
				"gateway-a/model-one": { input: null, output: null },
				'gateway-b/team/odd"model-two': { input: null, output: null },
			});
		});

		it("lists in the block exactly the fixture's unpriced models, from different providers, no more", () => {
			renderSection([
				...TWO,
				{ provider: "gateway-c", model: "model-three", tokens: 7 },
			]);
			expect(Object.keys(JSON.parse(textOf(starterBlock()) as string))).toEqual(
				[
					"gateway-a/model-one",
					'gateway-b/team/odd"model-two',
					"gateway-c/model-three",
				],
			);
		});

		it("with everything priced, keeps the one-line message and shows neither the keys nor the block", () => {
			renderSection([]);
			expect(
				screen.getByText("Every model in this window has a published price."),
			).toBeTruthy();
			expect(screen.queryByLabelText(/starter/i)).toBeNull();
			const text = screen.getByRole("region", { name: "Needs pricing" })
				.textContent as string;
			expect(text).not.toContain("price-overrides.json");
			expect(text).not.toContain("null");
		});

		it("has no axe violations with models to price", async () => {
			const view = renderSection(TWO);
			await expectNoAxeViolations(view.container);
		});

		it("has no axe violations with nothing to price", async () => {
			const view = renderSection([]);
			await expectNoAxeViolations(view.container);
		});
	});
});
