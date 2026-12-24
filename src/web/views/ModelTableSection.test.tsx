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
): ModelRow {
	return {
		key: `p/${model}`,
		provider: "p",
		model,
		notionalCost,
		tokens,
		unpricedTokens,
	};
}

const label = (key: string) => key.replace(/^p\//, "");

const rowTexts = () =>
	within(screen.getByRole("table"))
		.getAllByRole("row")
		.map((r) => r.textContent ?? "");

const familyButton = (name: string) =>
	screen.getByRole("button", { name: new RegExp(name) });

describe("sharePct", () => {
	it("is a one-decimal percentage, or '-' with nothing to divide by", () => {
		expect(sharePct(1, 3)).toBe("33.3%");
		expect(sharePct(0, 0)).toBe("-");
	});
});

// Sonnet (two versions) totals $5, Opus (one model) $3: 8 overall.
const sonnetAndOpus = () => [
	row("claude-sonnet-4-5", 4, 1_000),
	row("claude-sonnet-4", 1, 500),
	row("claude-opus-4-1", 3, 20),
];

const shows = (text: string) => rowTexts().some((t) => t.includes(text));

describe("ModelTableSection", () => {
	it("a family of one model stays a plain row labelled by labelFor: label, tokens, share, cost, no toggle", () => {
		render(
			<ModelTableSection
				models={[
					row("claude-opus-4-1", 3, 1_500),
					row("claude-haiku-4-5", 1, 20),
				]}
				labelFor={(key) => `label<${key}>`}
			/>,
		);
		expect(rowTexts()).toEqual([
			"ModelTokensShareNotional cost",
			"label<p/claude-opus-4-1>1.5k75.0%$3.00",
			"label<p/claude-haiku-4-5>2025.0%$1.00",
		]);
		expect(screen.queryAllByRole("button")).toEqual([]);
	});

	it("a multi-version family gets one collapsed row with summed tokens, share and cost", () => {
		render(<ModelTableSection models={sonnetAndOpus()} labelFor={label} />);
		const texts = rowTexts();
		expect(texts).toHaveLength(3);
		expect(texts[1]).toBe("Claude Sonnet1.5k62.5%$5.00");
		expect(texts[2]).toBe("claude-opus-4-12037.5%$3.00");
		expect(shows("claude-sonnet-4")).toBe(false);
		expect(familyButton("Claude Sonnet").getAttribute("aria-expanded")).toBe(
			"false",
		);
	});

	it("orders families by total cost, even when a single model outranks each version", () => {
		render(
			<ModelTableSection
				models={[
					row("claude-opus-4-1", 3, 10),
					row("claude-sonnet-4-5", 2, 10),
					row("claude-sonnet-4", 2, 10),
				]}
				labelFor={label}
			/>,
		);
		const texts = rowTexts();
		expect(texts[1]).toContain("Claude Sonnet");
		expect(texts[2]).toContain("claude-opus-4-1");
	});

	it("expanding a family reveals its versions beneath it with their own figures and labels", () => {
		render(<ModelTableSection models={sonnetAndOpus()} labelFor={label} />);
		const toggle = familyButton("Claude Sonnet");
		fireEvent.click(toggle);
		expect(toggle.getAttribute("aria-expanded")).toBe("true");
		expect(rowTexts()).toEqual([
			"ModelTokensShareNotional cost",
			"Claude Sonnet1.5k62.5%$5.00",
			"claude-sonnet-4-51.0k50.0%$4.00",
			"claude-sonnet-450012.5%$1.00",
			"claude-opus-4-12037.5%$3.00",
		]);
	});

	it("collapses again on a second click", () => {
		render(<ModelTableSection models={sonnetAndOpus()} labelFor={label} />);
		const toggle = familyButton("Claude Sonnet");
		fireEvent.click(toggle);
		fireEvent.click(toggle);
		expect(toggle.getAttribute("aria-expanded")).toBe("false");
		expect(rowTexts()).toHaveLength(3);
		expect(shows("claude-sonnet-4")).toBe(false);
	});

	it("families toggle independently, not like an accordion", () => {
		render(
			<ModelTableSection
				models={[
					row("claude-sonnet-4-5", 3, 10),
					row("claude-sonnet-4", 1, 10),
					row("claude-opus-4-1", 2, 10),
					row("claude-opus-4", 0.5, 10),
				]}
				labelFor={label}
			/>,
		);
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
		const { rerender } = render(
			<ModelTableSection
				models={[
					row("claude-sonnet-4-5", 4, 10),
					row("claude-sonnet-4", 2, 10),
					row("claude-opus-4-1", 2, 10),
					row("claude-opus-4", 1, 10),
				]}
				labelFor={label}
			/>,
		);
		fireEvent.click(familyButton("Claude Sonnet"));
		rerender(
			<ModelTableSection
				models={[
					row("claude-opus-4-1", 9, 10),
					row("claude-opus-4", 8, 10),
					row("claude-sonnet-4-5", 2, 10),
					row("claude-sonnet-4", 1, 10),
				]}
				labelFor={label}
			/>,
		);
		const texts = rowTexts();
		expect(texts[1]).toContain("Claude Opus");
		expect(texts[2]).toContain("Claude Sonnet");
		expect(texts).toHaveLength(5);
		expect(familyButton("Claude Sonnet").getAttribute("aria-expanded")).toBe(
			"true",
		);
		expect(familyButton("Claude Opus").getAttribute("aria-expanded")).toBe(
			"false",
		);
	});

	it("the toggle is a real button, so it is reachable and operable from the keyboard", () => {
		render(<ModelTableSection models={sonnetAndOpus()} labelFor={label} />);
		const toggle = familyButton("Claude Sonnet");
		expect(toggle.tagName).toBe("BUTTON");
		expect(toggle.getAttribute("type")).toBe("button");
		expect(toggle.hasAttribute("disabled")).toBe(false);
		toggle.focus();
		expect(document.activeElement).toBe(toggle);
	});

	it("unrecognised models fold under an Other family that expands to the per-model rows", () => {
		render(
			<ModelTableSection
				models={[row("mystery-a", 2, 7), row("mystery-b", 1, 3)]}
				labelFor={label}
			/>,
		);
		expect(rowTexts()[1]).toBe("Other10100.0%$3.00");
		fireEvent.click(familyButton("Other"));
		expect(rowTexts()).toEqual([
			"ModelTokensShareNotional cost",
			"Other10100.0%$3.00",
			"mystery-a766.7%$2.00",
			"mystery-b333.3%$1.00",
		]);
	});

	it("uses labelFor for the version rows", () => {
		render(
			<ModelTableSection
				models={[
					row("claude-sonnet-4-5", 3, 10),
					row("claude-sonnet-4", 1, 10),
				]}
				labelFor={(key) => `label<${key}>`}
			/>,
		);
		fireEvent.click(familyButton("Claude Sonnet"));
		expect(shows("label<p/claude-sonnet-4-5>")).toBe(true);
		expect(shows("label<p/claude-sonnet-4>")).toBe(true);
	});

	it("badges a lone model with unpriced tokens, naming how many in its title", () => {
		render(
			<ModelTableSection
				models={[
					row("claude-opus-4-1", 1, 10),
					row("claude-haiku-4-5", 0, 2_000, 2_000),
				]}
				labelFor={label}
			/>,
		);
		const badge = screen.getByText("no rate");
		expect(badge.getAttribute("title")).toBe(
			"2.0k tokens had no published rate",
		);
		expect(badge.closest("tr")?.textContent).toContain("claude-haiku-4-5");
		expect(screen.getAllByText("no rate")).toHaveLength(1);
	});

	it("flags a collapsed family that holds an unpriced version, and the version once expanded", () => {
		render(
			<ModelTableSection
				models={[
					row("claude-sonnet-4-5", 3, 10),
					row("claude-sonnet-4", 0, 2_000, 2_000),
				]}
				labelFor={label}
			/>,
		);
		const collapsed = screen.getByText("no rate");
		expect(collapsed.getAttribute("title")).toBe(
			"2.0k tokens had no published rate",
		);
		expect(collapsed.closest("tr")?.textContent).toContain("Claude Sonnet");
		fireEvent.click(familyButton("Claude Sonnet"));
		const rows = within(screen.getByRole("table")).getAllByRole("row");
		expect(within(rows[1] as HTMLElement).getByText("no rate")).toBeTruthy();
		expect(rows[2]?.textContent).toBe("claude-sonnet-4-510100.0%$3.00");
		expect(within(rows[2] as HTMLElement).queryByText("no rate")).toBeNull();
		expect(rows[3]?.textContent).toBe("claude-sonnet-4no rate2.0k0.0%$0.00");
		expect(within(rows[3] as HTMLElement).getByText("no rate")).toBeTruthy();
	});

	it("an all-unpriced family shows '-' for share, on the family and its versions, rather than dividing by zero", () => {
		render(
			<ModelTableSection
				models={[
					row("claude-sonnet-4-5", 0, 5, 5),
					row("claude-sonnet-4", 0, 5, 5),
				]}
				labelFor={label}
			/>,
		);
		expect(rowTexts()[1]).toBe("Claude Sonnetno rate10-$0.00");
		fireEvent.click(familyButton("Claude Sonnet"));
		expect(rowTexts().slice(2)).toEqual([
			"claude-sonnet-4-5no rate5-$0.00",
			"claude-sonnet-4no rate5-$0.00",
		]);
		expect(screen.getByRole("table").textContent).not.toContain("NaN");
	});

	it("no models -> an empty-state line, no table", () => {
		render(<ModelTableSection models={[]} labelFor={label} />);
		expect(screen.getByText("No usage recorded in this window.")).toBeTruthy();
		expect(screen.queryByRole("table")).toBeNull();
	});
});
