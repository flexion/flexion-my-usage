// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it } from "vitest";
import type { ProjectTotals, UsageRow } from "../../usage-payload";
import { expectNoAxeViolations } from "../a11y.fixtures.js";
import { projectsCsv, summaryCsv } from "../lib/csv";
import { ExportSection } from "./ExportSection";

afterEach(cleanup);

const usageRow = (over: Partial<UsageRow> = {}): UsageRow => ({
	day: "2026-09-01",
	source: "claude",
	provider: "anthropic",
	model: "m",
	responses: 1,
	input: 1,
	output: 2,
	cacheRead: 3,
	cacheWrite: 4,
	reasoning: 5,
	notionalCost: 0.5,
	unpricedTokens: 0,
	...over,
});

const folder = (over: Partial<ProjectTotals> = {}): ProjectTotals => ({
	project: "/home/me/code/app",
	responses: 2,
	tokens: 15,
	notionalCost: 0.5,
	...over,
});

type Saved = { filename: string; text: string };

function renderSection(
	rows: UsageRow[],
	projects: ProjectTotals[] = [folder()],
) {
	const saved: Saved[] = [];
	render(
		<ExportSection
			rows={rows}
			projects={projects}
			filename="my-usage-30d.csv"
			windowLabel="Last 30 days"
			save={(filename, text) => saved.push({ filename, text })}
		/>,
	);
	return saved;
}

const section = () => screen.getByRole("region", { name: "Export" });

describe("ExportSection", () => {
	it("the note names the window, the row grain and that nothing is sent", () => {
		renderSection([usageRow()]);
		expect(screen.getByRole("heading", { name: "Export" })).toBeTruthy();
		expect(section().textContent).toContain("Last 30 days");
		expect(section().textContent).toContain(
			"one row per day, source, provider and model",
		);
		expect(section().textContent).toContain("nothing is sent anywhere");
	});

	it("the note names the unpriced_tokens column and says a cost leaves those tokens out", () => {
		renderSection([usageRow()]);
		const note = section().textContent ?? "";
		expect(note).toContain("unpriced_tokens");
		expect(note).toMatch(
			/with unpriced tokens has a cost which leaves them out/,
		);
	});

	it("hands a line's unpriced tokens to save in the last column of both files", () => {
		const saved = renderSection([
			usageRow({ model: "ghost", notionalCost: 0, unpricedTokens: 15 }),
		]);
		fireEvent.click(screen.getByRole("button", { name: "Download CSV" }));
		fireEvent.click(
			screen.getByRole("button", { name: "Download summary by model CSV" }),
		);
		expect(saved[0]?.text.split("\r\n")[1]).toBe(
			"2026-09-01,claude,anthropic,ghost,1,1,2,3,4,5,0.000000,15",
		);
		expect(saved[1]?.text.split("\r\n").slice(1, 3)).toEqual([
			"claude,anthropic,ghost,1,1,2,3,4,5,0.000000,15",
			"TOTAL,,,1,1,2,3,4,5,0.000000,15",
		]);
	});

	it("hands the CSV of the window's rows and its filename to save when Download CSV is clicked", () => {
		const saved = renderSection([
			usageRow(),
			usageRow({ day: "2026-09-02", model: "n" }),
		]);
		expect(saved).toEqual([]);
		fireEvent.click(screen.getByRole("button", { name: "Download CSV" }));
		expect(saved).toHaveLength(1);
		expect(saved[0]?.filename).toBe("my-usage-30d.csv");
		expect(saved[0]?.text.split("\r\n")).toEqual([
			"date,source,provider,model,responses,input_tokens,output_tokens,cache_read_tokens,cache_write_tokens,reasoning_tokens,notional_cost_usd,unpriced_tokens",
			"2026-09-01,claude,anthropic,m,1,1,2,3,4,5,0.500000,0",
			"2026-09-02,claude,anthropic,n,1,1,2,3,4,5,0.500000,0",
			"",
		]);
	});

	it("offers no download for a window with no usage, and says so", () => {
		renderSection([]);
		expect(screen.queryByRole("button", { name: "Download CSV" })).toBeNull();
		expect(section().textContent).toContain(
			"No usage recorded in this window.",
		);
	});

	it("offers the daily detail, the summary by model and the projects as three buttons with distinct names", () => {
		renderSection([usageRow()]);
		const names = screen
			.getAllByRole("button")
			.map((button) => button.textContent);
		expect(names).toHaveLength(3);
		expect(new Set(names).size).toBe(3);
		expect(
			screen.getByRole("button", { name: "Download projects CSV" }),
		).toBeTruthy();
		expect(screen.getByRole("button", { name: "Download CSV" })).toBeTruthy();
		expect(
			screen.getByRole("button", { name: "Download summary by model CSV" }),
		).toBeTruthy();
	});

	it("hands the summary by model, under its own file name, to save when its button is clicked", () => {
		const rows = [
			usageRow({ model: "n", notionalCost: 2 }),
			usageRow({ day: "2026-09-02", model: "n", notionalCost: 1 }),
			usageRow({ model: "m", notionalCost: 4 }),
		];
		const saved = renderSection(rows);
		fireEvent.click(
			screen.getByRole("button", { name: "Download summary by model CSV" }),
		);
		expect(saved).toHaveLength(1);
		expect(saved[0]?.filename).toBe("my-usage-30d-by-model.csv");
		expect(saved[0]?.text).toBe(summaryCsv(rows));
		expect(saved[0]?.text.split("\r\n")).toEqual([
			"source,provider,model,responses,input_tokens,output_tokens,cache_read_tokens,cache_write_tokens,reasoning_tokens,notional_cost_usd,unpriced_tokens",
			"claude,anthropic,m,1,1,2,3,4,5,4.000000,0",
			"claude,anthropic,n,2,2,4,6,8,10,3.000000,0",
			"TOTAL,,,3,3,6,9,12,15,7.000000,0",
			"",
		]);
	});

	it("the note names the projects file", () => {
		renderSection([usageRow()]);
		const note = section().textContent ?? "";
		expect(note).toContain("The projects file");
		expect(note).toContain("one row per project folder");
		expect(note).toContain("Every file is built in this page");
	});

	it("hands the projects CSV, under its own file name, to save when its button is clicked", () => {
		const projects = [
			folder({ project: "/x/code/app", notionalCost: 1 }),
			folder({ project: "/y/code/app", notionalCost: 2 }),
			folder({ project: "/=sum,a", notionalCost: 0.25 }),
		];
		const saved = renderSection([usageRow()], projects);
		fireEvent.click(
			screen.getByRole("button", { name: "Download projects CSV" }),
		);
		expect(saved).toHaveLength(1);
		expect(saved[0]?.filename).toBe("my-usage-30d-by-project.csv");
		expect(saved[0]?.text).toBe(projectsCsv(projects));
		expect(saved[0]?.text.split("\r\n")).toEqual([
			"project,path,responses,tokens,notional_cost_usd",
			"code/app,/y/code/app,2,15,2.000000",
			"code/app,/x/code/app,2,15,1.000000",
			`"'=sum,a","/=sum,a",2,15,0.250000`,
			"TOTAL,,6,45,3.250000",
			"",
		]);
	});

	it("offers no download of any kind for a window with no usage", () => {
		renderSection([]);
		expect(screen.queryAllByRole("button")).toHaveLength(0);
		expect(
			screen.queryByRole("button", { name: "Download projects CSV" }),
		).toBeNull();
	});

	it("has no axe violations, with downloads offered or not", async () => {
		const { container, rerender } = render(
			<ExportSection
				rows={[usageRow()]}
				projects={[folder()]}
				filename="my-usage-30d.csv"
				windowLabel="Last 30 days"
				save={() => {}}
			/>,
		);
		await expectNoAxeViolations(container);
		rerender(
			<ExportSection
				rows={[]}
				projects={[]}
				filename="my-usage-30d.csv"
				windowLabel="Last 30 days"
				save={() => {}}
			/>,
		);
		await expectNoAxeViolations(container);
	});
});
