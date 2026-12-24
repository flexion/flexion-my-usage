// @vitest-environment jsdom
import { cleanup, render, screen, within } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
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
		expect(label.getAttribute("title")).toBe("/home/me/deep/er/code/app");
		expect(section().textContent).not.toContain("/home/me");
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

	it("keeps a real folder named Other apart from the Other row, across a re-render", () => {
		// Nine folders plus a real "/Other": the top eight are named, the last two fold into the
		// Other row, so "Other" is shown twice. Dropping the real folder's cost on the re-render
		// moves it down the table, which reorders the rows React has to keep apart.
		const data = (otherCost: number) => [
			total("/Other", { notionalCost: otherCost }),
			...Array.from({ length: PROJECT_TOP_N + 1 }, (_, i) =>
				total(`/w/p${i}`, { notionalCost: 100 - i }),
			),
		];
		const errors = vi.spyOn(console, "error").mockImplementation(() => {});
		try {
			const view = renderSection(data(1000));
			const labels = () =>
				screen
					.getAllByRole("row")
					.slice(1)
					.map((row) => cells(row)[0]);
			expect(labels()).toEqual([
				"Other",
				"w/p0",
				"w/p1",
				"w/p2",
				"w/p3",
				"w/p4",
				"w/p5",
				"w/p6",
				"Other",
			]);
			view.rerender(
				<ProjectsSection projects={data(95.5)} windowLabel="Last 30 days" />,
			);
			expect(labels()).toEqual([
				"w/p0",
				"w/p1",
				"w/p2",
				"w/p3",
				"w/p4",
				"Other",
				"w/p5",
				"w/p6",
				"Other",
			]);
			expect(errors).not.toHaveBeenCalled();
		} finally {
			errors.mockRestore();
		}
	});

	it("lists every folder path of a merged row on hover", () => {
		renderSection([
			total("/home/me/code/app", { notionalCost: 2 }),
			total("/work/code/app", { notionalCost: 1 }),
		]);
		const rows = screen.getAllByRole("row").slice(1);
		expect(rows).toHaveLength(1);
		expect(screen.getByText("code/app").getAttribute("title")).toBe(
			"/home/me/code/app\n/work/code/app",
		);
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
