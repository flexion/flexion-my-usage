// @vitest-environment jsdom
import { cleanup, render, screen, within } from "@testing-library/react";
import { afterEach, describe, expect, it } from "vitest";
import type { TokenMix } from "../../usage-payload";
import { EfficiencySection } from "./EfficiencySection";

afterEach(cleanup);

const mix = (over: Partial<TokenMix>): TokenMix => ({
	responses: 0,
	input: 0,
	output: 0,
	reasoning: 0,
	reasoningReportedOutput: 0,
	reasoningReportedResponses: 0,
	cacheRead: 0,
	cacheWrite: 0,
	toolReportingResponses: 0,
	toolUsingResponses: 0,
	toolCalls: [],
	...over,
});

const renderSection = (tokenMix: TokenMix) =>
	render(<EfficiencySection mix={tokenMix} windowLabel="Last 30 days" />);

const tile = (name: string) => screen.getByRole("region", { name });

describe("EfficiencySection", () => {
	it("shows cache hit rate, average input and output per response, and reasoning share", () => {
		renderSection(
			mix({
				responses: 10,
				input: 1_000,
				cacheRead: 8_000,
				cacheWrite: 1_000,
				output: 3_000,
				reasoning: 1_000,
				reasoningReportedOutput: 3_000,
				reasoningReportedResponses: 10,
			}),
		);
		expect(within(tile("Cache hit rate")).getByText("80.0%")).toBeTruthy();
		// 10,000 input-side tokens over 10 responses.
		expect(
			within(tile("Avg input per response")).getByText("1.0k"),
		).toBeTruthy();
		// 4,000 output-side tokens (output plus reasoning) over 10 responses.
		expect(
			within(tile("Avg output per response")).getByText("400"),
		).toBeTruthy();
		expect(within(tile("Reasoning share")).getByText("25.0%")).toBeTruthy();
		expect(screen.getByRole("heading", { name: "Efficiency" })).toBeTruthy();
	});

	it("names the window on each figure", () => {
		renderSection(mix({ responses: 1, input: 5, output: 5 }));
		expect(
			within(tile("Cache hit rate")).getByText(/Last 30 days/),
		).toBeTruthy();
	});

	it("a window with no responses gets an honest empty state: no tiles, no zeros", () => {
		const { container } = render(
			<EfficiencySection mix={mix({})} windowLabel="Last 7 days" />,
		);
		expect(screen.getByRole("heading", { name: "Efficiency" })).toBeTruthy();
		expect(
			screen.getByText(
				"No responses in this window, so there is no efficiency to show.",
			),
		).toBeTruthy();
		expect(screen.queryByRole("region", { name: "Cache hit rate" })).toBeNull();
		expect(container.textContent).not.toMatch(/0\.0%|NaN/);
	});

	it("a figure that can't be measured reads as a dash, not 0%", () => {
		// Responses with no input-side tokens and no output-side tokens.
		renderSection(mix({ responses: 3 }));
		expect(within(tile("Cache hit rate")).getByText("-")).toBeTruthy();
		expect(within(tile("Reasoning share")).getByText("-")).toBeTruthy();
		expect(within(tile("Avg input per response")).getByText("0")).toBeTruthy();
	});

	it("a real 0% is shown as 0.0%: no cache reads against fresh input is a measurement", () => {
		renderSection(
			mix({
				responses: 2,
				input: 100,
				output: 50,
				reasoningReportedOutput: 50,
				reasoningReportedResponses: 2,
			}),
		);
		expect(within(tile("Cache hit rate")).getByText("0.0%")).toBeTruthy();
		expect(within(tile("Reasoning share")).getByText("0.0%")).toBeTruthy();
	});

	it("says reasoning is not reported, rather than 0.0%, when every response came from a source with no reasoning split", () => {
		// Claude Code counts thinking tokens inside output, so its reasoning is always 0.
		renderSection(
			mix({
				responses: 4,
				input: 100,
				output: 8_000,
				reasoning: 0,
				reasoningReportedOutput: 0,
				reasoningReportedResponses: 0,
			}),
		);
		const share = tile("Reasoning share");
		expect(within(share).getByText("-")).toBeTruthy();
		expect(share.textContent).toContain("not reported");
		expect(share.textContent).not.toContain("0.0%");
		// The tiles that don't depend on a reasoning split still show their figures.
		expect(
			within(tile("Avg output per response")).getByText("2.0k"),
		).toBeTruthy();
	});

	it("an opencode-style window of input-only responses shows no share but does not say reasoning is not reported", () => {
		renderSection(
			mix({ responses: 3, input: 900, reasoningReportedResponses: 3 }),
		);
		const share = tile("Reasoning share");
		expect(within(share).getByText("-")).toBeTruthy();
		expect(share.textContent).toContain("no output yet");
		expect(share.textContent).not.toContain("not reported");
	});

	it("when the only output came from a source with no reasoning split, says not reported rather than no output yet", () => {
		renderSection(
			mix({
				responses: 2,
				input: 17,
				output: 8_000,
				reasoningReportedOutput: 0,
				reasoningReportedResponses: 1,
			}),
		);
		const share = tile("Reasoning share");
		expect(within(share).getByText("-")).toBeTruthy();
		expect(share.textContent).toContain("not reported");
		expect(share.textContent).not.toContain("no output yet");
		expect(
			within(tile("Avg output per response")).getByText("4.0k"),
		).toBeTruthy();
	});

	it("a reporting source whose output-side tokens are all reasoning shows 100.0%", () => {
		renderSection(
			mix({ responses: 1, reasoning: 500, reasoningReportedResponses: 1 }),
		);
		const share = tile("Reasoning share");
		expect(within(share).getByText("100.0%")).toBeTruthy();
		expect(share.textContent).toContain("of output plus reasoning tokens");
	});

	it("in a mixed window, measures reasoning only over the output of sources that report it and says so", () => {
		renderSection(
			mix({
				responses: 3,
				output: 10_000,
				reasoning: 1_000,
				reasoningReportedOutput: 1_000,
				reasoningReportedResponses: 1,
			}),
		);
		const share = tile("Reasoning share");
		expect(within(share).getByText("50.0%")).toBeTruthy();
		expect(share.textContent).not.toContain("not reported");
		expect(share.textContent).toContain("for sources that report it");
	});
});

describe("EfficiencySection tool use", () => {
	const topTools = () => screen.queryByRole("region", { name: "Top tools" });

	it("shows the share of responses that called a tool, and the tools by calls", () => {
		renderSection(
			mix({
				responses: 10,
				toolReportingResponses: 10,
				toolUsingResponses: 4,
				toolCalls: [
					{ tool: "Read", calls: 12 },
					{ tool: "Bash", calls: 3 },
				],
			}),
		);
		const rate = tile("Tool-use rate");
		expect(within(rate).getByText("40.0%")).toBeTruthy();
		expect(rate.textContent).toContain("Last 30 days");
		expect(rate.textContent).toContain("of responses that called a tool");
		expect(rate.textContent).not.toContain("for sources that report it");
		const list = topTools();
		expect(
			within(list as HTMLElement)
				.getAllByRole("listitem")
				.map((item) => item.textContent),
		).toEqual(["Read12", "Bash3"]);
	});

	it("says it is not read, rather than 0.0%, when no source in the window has its tool calls read", () => {
		// opencode: its tool calls are in a table this reader never reads.
		renderSection(mix({ responses: 3, input: 100 }));
		const rate = tile("Tool-use rate");
		expect(within(rate).getByText("-")).toBeTruthy();
		expect(rate.textContent).toContain("not read from this window's sources");
		expect(rate.textContent).not.toContain("0.0%");
		expect(topTools()).toBeNull();
	});

	it("a real 0.0% is shown as one, with a line saying no tool was called", () => {
		renderSection(mix({ responses: 3, toolReportingResponses: 3 }));
		expect(within(tile("Tool-use rate")).getByText("0.0%")).toBeTruthy();
		expect(topTools()?.textContent).toContain("No tool calls in this window");
		expect(within(topTools() as HTMLElement).queryByRole("list")).toBeNull();
	});

	it("in a mixed window, measures only the sources that record tool calls and says so", () => {
		renderSection(
			mix({
				responses: 6,
				toolReportingResponses: 2,
				toolUsingResponses: 1,
				toolCalls: [{ tool: "Read", calls: 1 }],
			}),
		);
		const rate = tile("Tool-use rate");
		expect(within(rate).getByText("50.0%")).toBeTruthy();
		expect(rate.textContent).toContain("for sources that report it");
	});

	it("shows five tools at most", () => {
		renderSection(
			mix({
				responses: 7,
				toolReportingResponses: 7,
				toolUsingResponses: 7,
				toolCalls: ["a", "b", "c", "d", "e", "f", "g"].map((tool, i) => ({
					tool,
					calls: 10 - i,
				})),
			}),
		);
		expect(
			within(topTools() as HTMLElement)
				.getAllByRole("listitem")
				.map((item) => item.textContent),
		).toEqual(["a10", "b9", "c8", "d7", "e6"]);
	});

	it("shows no tool-use tile in a window with no responses", () => {
		render(<EfficiencySection mix={mix({})} windowLabel="Last 7 days" />);
		expect(screen.queryByRole("region", { name: "Tool-use rate" })).toBeNull();
		expect(topTools()).toBeNull();
	});
});
