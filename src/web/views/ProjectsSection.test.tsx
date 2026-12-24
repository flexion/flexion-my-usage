// @vitest-environment jsdom
import { cleanup, render, screen, within } from "@testing-library/react";
import { afterEach, describe, expect, it } from "vitest";
import type { ProjectTotals } from "../../usage-payload";
import { PROJECT_TOP_N } from "../lib/projects";
import { ProjectsSection } from "./ProjectsSection";

afterEach(cleanup);

const total = (
	project: string,
	over: Partial<ProjectTotals> = {},
): ProjectTotals => ({
	project,
	responses: 1,
	tokens: 1,
	notionalCost: 0,
	...over,
});

const renderSection = (projects: ProjectTotals[]) =>
	render(<ProjectsSection projects={projects} windowLabel="Last 30 days" />);

const section = () => screen.getByRole("region", { name: "Projects" });

const cells = (row: HTMLElement) =>
	within(row)
		.getAllByRole("cell")
		.map((cell) => cell.textContent);

describe("ProjectsSection", () => {
	it("lists each project with its responses, tokens, notional cost and share of the cost", () => {
		renderSection([
			total("/home/me/code/app", {
				responses: 1_234,
				tokens: 2_500_000,
				notionalCost: 7.5,
			}),
			total("/home/me/code/lib", {
				responses: 3,
				tokens: 900,
				notionalCost: 2.5,
			}),
		]);
		expect(screen.getByRole("heading", { name: "Projects" })).toBeTruthy();
		const rows = screen.getAllByRole("row");
		expect(
			within(rows[0] as HTMLElement)
				.getAllByRole("columnheader")
				.map((cell) => cell.textContent),
		).toEqual(["Project", "Responses", "Tokens", "Notional cost", "Share"]);
		expect(rows.slice(1).map(cells)).toEqual([
			["code/app", "1,234", "2.50M", "$7.50", "75.0%"],
			["code/lib", "3", "900", "$2.50", "25.0%"],
		]);
	});

	it("shows only the last two segments of a path, with the full path on hover", () => {
		renderSection([total("/home/me/deep/er/code/app", { notionalCost: 1 })]);
		const label = screen.getByText("code/app");
		expect(label.textContent).toBe("code/app");
		expect(label.getAttribute("title")).toBe("/home/me/deep/er/code/app");
		expect(section().textContent).not.toContain("/home/me");
	});

	it("shows a project with no known folder as unknown", () => {
		renderSection([total("unknown", { notionalCost: 1 })]);
		expect(cells(screen.getAllByRole("row")[1] as HTMLElement)[0]).toBe(
			"unknown",
		);
	});

	it("folds the tail into a last Other row", () => {
		renderSection(
			Array.from({ length: PROJECT_TOP_N + 2 }, (_, i) =>
				total(`/w/p${i}`, { notionalCost: 100 - i }),
			),
		);
		const rows = screen.getAllByRole("row").slice(1);
		expect(rows).toHaveLength(PROJECT_TOP_N + 1);
		expect(cells(rows.at(-1) as HTMLElement).slice(0, 2)).toEqual([
			"Other",
			"2",
		]);
		expect(screen.queryByText("w/p9")).toBeNull();
	});

	it("shows no share when nothing in the window had a cost", () => {
		renderSection([total("/a/x"), total("/a/y")]);
		expect(
			screen
				.getAllByRole("row")
				.slice(1)
				.map((row) => cells(row).at(-1)),
		).toEqual(["-", "-"]);
	});

	it("says there is nothing to show when the window has no usage", () => {
		renderSection([]);
		expect(screen.queryByRole("table")).toBeNull();
		expect(section().textContent).toContain(
			"No usage recorded in this window.",
		);
	});

	it("says what the table is over and that only folder paths are read", () => {
		renderSection([total("/a/x", { notionalCost: 1 })]);
		expect(section().textContent).toContain("Last 30 days");
		expect(section().textContent).toContain("never file contents");
	});
});
