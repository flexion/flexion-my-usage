import { describe, expect, it } from "vitest";
import type { ProjectTotals } from "../../usage-payload";
import { PROJECT_TOP_N, projectLabel, projectRows } from "./projects";

describe("projectLabel", () => {
	it.each([
		["/home/me/code/app", "code/app"],
		["/home/me/code/app/", "code/app"],
		["/code/app", "code/app"],
		["/app", "app"],
		["/", "/"],
		["unknown", "unknown"],
		["C:\\Users\\me\\proj", "me/proj"],
		["C:\\", "C:"],
		["/home//me///app", "me/app"],
	])("shows the last two segments of %s as %s", (path, label) => {
		expect(projectLabel(path)).toBe(label);
	});
});

const total = (
	project: string,
	notionalCost: number,
	over: Partial<ProjectTotals> = {},
): ProjectTotals => ({
	project,
	responses: 1,
	tokens: 10,
	notionalCost,
	...over,
});

describe("projectRows", () => {
	it("has no rows for a window with no projects", () => {
		expect(projectRows([])).toEqual([]);
	});

	it("labels each project by its last two segments and gives its share of the window's cost", () => {
		expect(
			projectRows([
				total("/home/me/code/app", 3, { responses: 4, tokens: 700 }),
				total("/home/me/code/lib", 1),
			]),
		).toEqual([
			{
				label: "code/app",
				paths: ["/home/me/code/app"],
				responses: 4,
				tokens: 700,
				notionalCost: 3,
				share: 0.75,
				other: false,
			},
			{
				label: "code/lib",
				paths: ["/home/me/code/lib"],
				responses: 1,
				tokens: 10,
				notionalCost: 1,
				share: 0.25,
				other: false,
			},
		]);
	});

	it("keeps the order it is given, largest cost first", () => {
		expect(
			projectRows([total("/a/x", 2), total("/a/y", 5), total("/a/z", 2)]).map(
				(row) => row.label,
			),
		).toEqual(["a/y", "a/x", "a/z"]);
	});

	it("breaks a cost tie by tokens, then label", () => {
		expect(
			projectRows([
				total("/a/c", 1, { tokens: 5 }),
				total("/a/b", 1, { tokens: 9 }),
				total("/a/a", 1, { tokens: 5 }),
			]).map((row) => row.label),
		).toEqual(["a/b", "a/a", "a/c"]);
	});

	it("merges two folders that share their last two segments into one row, naming both", () => {
		const [row, ...rest] = projectRows([
			total("/home/me/code/app", 2, { responses: 2, tokens: 30 }),
			total("/work/code/app", 1, { responses: 3, tokens: 5 }),
		]);
		expect(rest).toEqual([]);
		expect(row).toMatchObject({
			label: "code/app",
			paths: ["/home/me/code/app", "/work/code/app"],
			responses: 5,
			tokens: 35,
			notionalCost: 3,
			share: 1,
		});
	});

	it("folds everything past the top N into a last Other row that holds the rest", () => {
		const many = Array.from({ length: PROJECT_TOP_N + 2 }, (_, i) =>
			total(`/w/p${i}`, 100 - i, { responses: 2, tokens: 3 }),
		);
		const rows = projectRows(many);
		expect(rows).toHaveLength(PROJECT_TOP_N + 1);
		expect(rows.slice(0, PROJECT_TOP_N).map((row) => row.label)).toEqual(
			many
				.slice(0, PROJECT_TOP_N)
				.map((entry) => `w/${entry.project.slice(3)}`),
		);
		expect(rows.slice(0, PROJECT_TOP_N).some((row) => row.other)).toBe(false);
		const grand = many.reduce((sum, entry) => sum + entry.notionalCost, 0);
		const tail =
			(many[PROJECT_TOP_N]?.notionalCost ?? 0) +
			(many[PROJECT_TOP_N + 1]?.notionalCost ?? 0);
		expect(rows.at(-1)).toEqual({
			label: "Other",
			paths: [],
			responses: 4,
			tokens: 6,
			notionalCost: tail,
			share: tail / grand,
			other: true,
		});
	});

	it("counts the top N by merged label, not by folder", () => {
		const rows = projectRows(
			[
				...Array.from({ length: PROJECT_TOP_N }, (_, i) =>
					total(`/w/p${i}`, 10),
				),
				total("/other/w/p0", 1),
			],
			PROJECT_TOP_N,
		);
		expect(rows).toHaveLength(PROJECT_TOP_N);
		expect(rows.some((row) => row.other)).toBe(false);
	});

	it("takes a smaller top N when asked", () => {
		expect(
			projectRows(
				[total("/a/x", 3), total("/a/y", 2), total("/a/z", 1)],
				1,
			).map((row) => [row.label, row.other]),
		).toEqual([
			["a/x", false],
			["Other", true],
		]);
	});

	it("has no share when nothing in the window had a cost", () => {
		expect(
			projectRows([total("/a/x", 0), total("/a/y", 0)]).map((row) => row.share),
		).toEqual([null, null]);
	});
});
