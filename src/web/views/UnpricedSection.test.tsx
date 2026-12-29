// @vitest-environment jsdom
import { cleanup, render, screen, within } from "@testing-library/react";
import { afterEach, describe, expect, it } from "vitest";
import type { UnpricedModel } from "../../usage-payload";
import { expectNoAxeViolations } from "../a11y.fixtures.js";
import {
	DESKTOP,
	PHONE,
	restoreScreenWidth,
	setScreenWidth,
} from "../screenWidth.fixtures.js";
import { UnpricedSection } from "./UnpricedSection";

afterEach(cleanup);
afterEach(restoreScreenWidth);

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

		const starterBlock = () =>
			screen.getByLabelText(/starter/i) as HTMLTextAreaElement;

		it("says that a price-overrides.json beside the cached price table prices them, in USD per million tokens, and points at the README's Price overrides section", () => {
			renderSection(TWO);
			const sentence = screen.getByText(/USD per million tokens/i);
			expect(sentence.textContent).toContain("price-overrides.json");
			expect(sentence.textContent).toContain("cached price table");
			expect(sentence.textContent).toContain("README");
			expect(sentence.textContent).toContain("Price overrides");
		});

		it("says that a model whose responses used cache tokens needs cacheRead and cacheWrite rates too, which the starter leaves out", () => {
			renderSection(TWO);
			const sentence = screen.getByText(/cache tokens/i);
			expect(sentence.textContent).toContain("cacheRead");
			expect(sentence.textContent).toContain("cacheWrite");
			expect(sentence.textContent).toContain("input and output");
			const entries = Object.values(JSON.parse(starterBlock().value));
			for (const entry of entries) {
				expect(Object.keys(entry as object)).toEqual(["input", "output"]);
			}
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
			expect(block.tagName).toBe("TEXTAREA");
			expect(block.readOnly).toBe(true);
			expect(JSON.parse(block.value)).toEqual({
				"gateway-a/model-one": { input: null, output: null },
				'gateway-b/team/odd"model-two': { input: null, output: null },
			});
			expect(Object.keys(JSON.parse(block.value))).toEqual([
				"gateway-a/model-one",
				'gateway-b/team/odd"model-two',
			]);
		});

		it("puts the starter block below the table", () => {
			renderSection(TWO);
			expect(
				screen.getByRole("table").compareDocumentPosition(starterBlock()) &
					Node.DOCUMENT_POSITION_FOLLOWING,
			).toBeTruthy();
		});

		it("with everything priced, keeps the one-line message and shows neither the keys nor the block", () => {
			renderSection([]);
			expect(
				screen.getByText("Every model in this window has a published price."),
			).toBeTruthy();
			expect(screen.queryByLabelText(/starter/i)).toBeNull();
			expect(
				screen.getByRole("region", { name: "Needs pricing" }).textContent,
			).not.toContain("price-overrides.json");
		});

		it("has no axe violations with models to price", async () => {
			const view = renderSection(TWO);
			await expectNoAxeViolations(view.container);
		});
	});
});

describe("UnpricedSection, narrow screens", () => {
	const scroller = () =>
		screen.getByRole("region", { name: "Models needing a price, scrollable" });

	it("sits its table in a sideways scroller named for the table", () => {
		renderSection([{ provider: "gw", model: "m", tokens: 10 }]);
		expect(scroller().style.overflowX).toBe("auto");
		expect(
			within(scroller()).getByRole("table", { name: "Models needing a price" }),
		).toBeTruthy();
	});

	it.each([
		["a phone's", "0", PHONE],
		["a desktop's", null, DESKTOP],
	])(
		"%s width makes the scroller's tab stop %s",
		(_screen, width, tabindex) => {
			setScreenWidth(width);
			renderSection([{ provider: "gw", model: "m", tokens: 10 }]);
			expect(scroller().getAttribute("tabindex")).toBe(tabindex);
		},
	);

	it("has no axe violation on a phone, with the scroller a tab stop", async () => {
		setScreenWidth(PHONE);
		const view = renderSection([{ provider: "gw", model: "m", tokens: 10 }]);
		await expectNoAxeViolations(view.container);
	}, 20_000);
});
