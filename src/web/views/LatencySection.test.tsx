// @vitest-environment jsdom
import { cleanup, render, screen, within } from "@testing-library/react";
import { afterEach, describe, expect, it } from "vitest";
import type {
	LatencySource,
	LatencyUsage,
	ModelLatency,
} from "../../usage-payload";
import { LatencySection } from "./LatencySection";

afterEach(cleanup);

const bareId = (key: string) => key.slice(key.indexOf("/") + 1);

const model = (
	over: Partial<ModelLatency> & { model: string },
): ModelLatency => ({
	provider: "p",
	responses: 1,
	p50: 1_000,
	p95: 1_000,
	p99: 1_000,
	...over,
});

const source = (
	name: string,
	responses: number,
	timed: number,
): LatencySource => ({ source: name, responses, timed });

const renderSection = (
	latency: LatencyUsage,
	labelFor: (key: string) => string = bareId,
) =>
	render(
		<LatencySection
			latency={latency}
			labelFor={labelFor}
			windowLabel="Last 30 days"
		/>,
	);

const section = () => screen.getByRole("region", { name: "Response latency" });

describe("LatencySection", () => {
	it("lists each model's responses and p50, p95 and p99 as durations, in the order given", () => {
		renderSection({
			sources: [source("opencode", 40, 40)],
			byModel: [
				model({
					model: "slow",
					responses: 30,
					p50: 2_500,
					p95: 12_340,
					p99: 90_000,
				}),
				model({
					model: "fast",
					responses: 10,
					p50: 180,
					p95: 850,
					p99: 1_000,
				}),
			],
		});
		expect(
			screen.getByRole("heading", { name: "Response latency" }),
		).toBeTruthy();
		const rows = screen.getAllByRole("row");
		expect(
			within(rows[0] as HTMLElement)
				.getAllByRole("columnheader")
				.map((cell) => cell.textContent),
		).toEqual(["Model", "Responses", "p50", "p95", "p99"]);
		expect(
			rows.slice(1).map((row) =>
				within(row)
					.getAllByRole("cell")
					.map((cell) => cell.textContent),
			),
		).toEqual([
			["slow", "30", "2.5 s", "12.3 s", "1 min 30 s"],
			["fast", "10", "180 ms", "850 ms", "1.0 s"],
		]);
	});

	it("names each model through the page's labeler, so a clashing id shows its provider", () => {
		renderSection(
			{
				sources: [source("opencode", 2, 2)],
				byModel: [
					model({ provider: "a", model: "dup" }),
					model({ provider: "b", model: "dup" }),
				],
			},
			(key) => key,
		);
		expect(
			screen
				.getAllByRole("row")
				.slice(1)
				.map((row) => within(row).getAllByRole("cell")[0]?.textContent),
		).toEqual(["a/dup", "b/dup"]);
	});

	it("names the window it covers", () => {
		renderSection({
			sources: [source("opencode", 1, 1)],
			byModel: [model({ model: "m" })],
		});
		expect(section().textContent).toContain("Last 30 days");
	});

	it("says how many of each reporting source's responses had a duration", () => {
		renderSection({
			sources: [source("claude", 12, 9), source("opencode", 3_000, 2_500)],
			byModel: [model({ model: "m", responses: 2_509 })],
		});
		expect(section().textContent).toContain("claude: 9 of 12 responses");
		expect(section().textContent).toContain(
			"opencode: 2,500 of 3,000 responses",
		);
	});

	it("lists a source with no duration data as not reported, never as zero, and shows no figures for it", () => {
		renderSection({
			sources: [source("opencode", 5, 5), source("other", 7, 0)],
			byModel: [model({ model: "m", responses: 5 })],
		});
		expect(section().textContent).toContain("other: not reported");
		expect(section().textContent).toContain("opencode: 5 of 5 responses");
		expect(section().textContent).not.toMatch(/other: (0|7)/);
		expect(section().textContent).not.toMatch(/NaN/);
		// No figures appear next to "other": no row for it, and nothing after its name but the note.
		expect(section().textContent).not.toMatch(/other\s*:?\s*\d/);
		expect(
			screen
				.getAllByRole("row")
				.some((row) => row.textContent?.includes("other")),
		).toBe(false);
	});

	it("says the figures pool every source, and that sources time a response differently", () => {
		renderSection({
			sources: [source("opencode", 1, 1)],
			byModel: [model({ model: "m" })],
		});
		expect(section().textContent).toContain("pool every source");
		expect(section().textContent).toContain("creation to completion");
		expect(section().textContent).toContain("last line");
	});

	it("when no source in the window has durations, says so, with no table, no zero and no percentages", () => {
		renderSection({
			sources: [source("claude", 4, 0), source("other", 2, 0)],
			byModel: [],
		});
		expect(
			screen.getByRole("heading", { name: "Response latency" }),
		).toBeTruthy();
		expect(section().textContent).toContain(
			"No source in this window reports how long a response took",
		);
		expect(section().textContent).toContain("claude: not reported");
		expect(section().textContent).toContain("other: not reported");
		expect(section().textContent).not.toContain("0 of 4");
		expect(screen.queryByRole("table")).toBeNull();
		expect(section().textContent).not.toMatch(/\b0 (ms|s)\b|NaN|%/);
	});

	it("when the window has no responses at all, says that instead, with no table", () => {
		renderSection({ sources: [], byModel: [] });
		expect(
			screen.getByRole("heading", { name: "Response latency" }),
		).toBeTruthy();
		expect(section().textContent).toContain("No responses in this window");
		expect(section().textContent).not.toContain("No source in this window");
		expect(section().textContent).not.toContain("not reported");
		expect(screen.queryByRole("table")).toBeNull();
	});
});
