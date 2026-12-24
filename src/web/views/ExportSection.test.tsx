// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it } from "vitest";
import type { UsageRow } from "../../usage-payload";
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
	...over,
});

type Saved = { filename: string; text: string };

function renderSection(rows: UsageRow[]) {
	const saved: Saved[] = [];
	render(
		<ExportSection
			rows={rows}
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
			"date,source,provider,model,responses,input_tokens,output_tokens,cache_read_tokens,cache_write_tokens,reasoning_tokens,notional_cost_usd",
			"2026-09-01,claude,anthropic,m,1,1,2,3,4,5,0.500000",
			"2026-09-02,claude,anthropic,n,1,1,2,3,4,5,0.500000",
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
});
