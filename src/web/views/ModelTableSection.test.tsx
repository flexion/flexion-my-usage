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

describe("ModelTableSection", () => {
	it("a family of one model stays a plain row: label, tokens, share, cost, no toggle", () => {
		render(
			<ModelTableSection
				models={[
					row("claude-opus-4-1", 3, 1_500),
					row("claude-haiku-4-5", 1, 20),
				]}
				labelFor={label}
			/>,
		);
		expect(rowTexts()).toEqual([
			"ModelTokensShareNotional cost",
			"claude-opus-4-11.5k75.0%$3.00",
			"claude-haiku-4-52025.0%$1.00",
		]);
		expect(screen.queryAllByRole("button")).toEqual([]);
	});

	it("a multi-version family gets one collapsed row with summed tokens, share and cost", () => {
		render(
			<ModelTableSection
				models={[
					row("claude-sonnet-4-5", 3, 1_000),
					row("claude-sonnet-4", 1, 500),
					row("claude-opus-4-1", 4, 20),
				]}
				labelFor={label}
			/>,
		);
		const texts = rowTexts();
		expect(texts).toHaveLength(3);
		expect(texts[1]).toContain("Claude Sonnet");
		expect(texts[1]).toContain("1.5k50.0%$4.00");
		expect(texts[2]).toContain("claude-opus-4-1");
		expect(screen.queryByText("claude-sonnet-4-5")).toBeNull();
		expect(screen.queryByText("claude-sonnet-4")).toBeNull();
		const toggle = familyButton("Claude Sonnet");
		expect(toggle.getAttribute("aria-expanded")).toBe("false");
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
		render(
			<ModelTableSection
				models={[
					row("claude-sonnet-4-5", 3, 1_000),
					row("claude-sonnet-4", 1, 500),
					row("claude-opus-4-1", 4, 20),
				]}
				labelFor={label}
			/>,
		);
		const toggle = familyButton("Claude Sonnet");
		fireEvent.click(toggle);
		expect(toggle.getAttribute("aria-expanded")).toBe("true");
		const texts = rowTexts();
		expect(texts).toHaveLength(5);
		expect(texts[1]).toContain("Claude Sonnet");
		expect(texts[2]).toContain("claude-sonnet-4-5");
		expect(texts[2]).toContain("1.0k37.5%$3.00");
		expect(texts[3]).toContain("claude-sonnet-4");
		expect(texts[3]).toContain("50012.5%$1.00");
		expect(texts[4]).toContain("claude-opus-4-1");
	});

	it("collapses again on a second click, and families toggle independently", () => {
		render(
			<ModelTableSection
				models={[
					row("claude-sonnet-4-5", 3, 10),
					row("claude-sonnet-4", 1, 10),
					row("claude-opus-4-1", 2, 10),
					row("claude-opus-4", 1, 10),
				]}
				labelFor={label}
			/>,
		);
		const sonnet = familyButton("Claude Sonnet");
		const opus = familyButton("Claude Opus");
		fireEvent.click(sonnet);
		expect(sonnet.getAttribute("aria-expanded")).toBe("true");
		expect(opus.getAttribute("aria-expanded")).toBe("false");
		expect(screen.queryByText("claude-opus-4-1")).toBeNull();
		fireEvent.click(sonnet);
		expect(sonnet.getAttribute("aria-expanded")).toBe("false");
		expect(screen.queryByText("claude-sonnet-4-5")).toBeNull();
	});

	it("the toggle is a real button, so it is reachable and operable from the keyboard", () => {
		render(
			<ModelTableSection
				models={[
					row("claude-sonnet-4-5", 3, 10),
					row("claude-sonnet-4", 1, 10),
				]}
				labelFor={label}
			/>,
		);
		const toggle = familyButton("Claude Sonnet");
		expect(toggle.tagName).toBe("BUTTON");
		expect(toggle.getAttribute("type")).toBe("button");
		expect(toggle.hasAttribute("disabled")).toBe(false);
	});

	it("unrecognised models fold under an Other family that expands to the per-model rows", () => {
		render(
			<ModelTableSection
				models={[row("mystery-a", 2, 7), row("mystery-b", 1, 3)]}
				labelFor={label}
			/>,
		);
		expect(rowTexts()[1]).toContain("Other");
		expect(rowTexts()[1]).toContain("10");
		fireEvent.click(familyButton("Other"));
		const texts = rowTexts();
		expect(texts[2]).toContain("mystery-a");
		expect(texts[3]).toContain("mystery-b");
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
		expect(screen.getByText("label<p/claude-sonnet-4-5>")).toBeTruthy();
		expect(screen.getByText("label<p/claude-sonnet-4>")).toBeTruthy();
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
		const versionRow = screen.getByText("claude-sonnet-4").closest("tr");
		expect(within(versionRow as HTMLElement).getByText("no rate")).toBeTruthy();
		const cleanRow = screen.getByText("claude-sonnet-4-5").closest("tr");
		expect(within(cleanRow as HTMLElement).queryByText("no rate")).toBeNull();
	});

	it("an all-unpriced window shows '-' for share rather than dividing by zero", () => {
		render(
			<ModelTableSection
				models={[row("mystery", 0, 5, 5), row("claude-sonnet-4-5", 0, 5, 5)]}
				labelFor={label}
			/>,
		);
		expect(screen.getByRole("table").textContent).toContain("-$0.00");
		expect(screen.getByRole("table").textContent).not.toContain("NaN");
	});

	it("no models -> an empty-state line, no table", () => {
		render(<ModelTableSection models={[]} labelFor={label} />);
		expect(screen.getByText("No usage recorded in this window.")).toBeTruthy();
		expect(screen.queryByRole("table")).toBeNull();
	});
});
