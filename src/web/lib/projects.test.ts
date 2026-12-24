import { describe, expect, it } from "vitest";
import type { ProjectTotals } from "../../usage-payload";
import { projectLabel, projectRows } from "./projects";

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

	it("orders by notional cost, largest first, after merging", () => {
		expect(
			projectRows([
				total("/a/x", 5, { tokens: 100 }),
				total("/p/q/y", 3),
				total("/r/q/y", 3),
			]).map((row) => row.label),
		).toEqual(["q/y", "a/x"]);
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
		const many = Array.from({ length: 10 }, (_, i) =>
			total(`/w/p${i}`, 100 - i, { responses: 2, tokens: 3 }),
		);
		const rows = projectRows(many);
		expect(rows.map((row) => row.label)).toEqual([
			"w/p0",
			"w/p1",
			"w/p2",
			"w/p3",
			"w/p4",
			"w/p5",
			"w/p6",
			"w/p7",
			"Other",
		]);
		expect(rows.slice(0, 8).some((row) => row.other)).toBe(false);
		// 100 + 99 + ... + 91 = 955; the tail is 92 + 91 = 183.
		expect(rows.at(-1)).toEqual({
			label: "Other",
			paths: [],
			responses: 4,
			tokens: 6,
			notionalCost: 183,
			share: 183 / 955,
			other: true,
		});
	});

	it("counts the top N by merged label, not by folder", () => {
		const rows = projectRows([
			...Array.from({ length: 8 }, (_, i) => total(`/w/p${i}`, 10)),
			total("/other/w/p0", 1),
		]);
		expect(rows).toHaveLength(8);
		expect(rows.some((row) => row.other)).toBe(false);
	});

	it("has no share when nothing in the window had a cost", () => {
		expect(
			projectRows([total("/a/x", 0), total("/a/y", 0)]).map((row) => row.share),
		).toEqual([null, null]);
	});
});
