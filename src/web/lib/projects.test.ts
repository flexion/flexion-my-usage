import { describe, expect, it } from "vitest";
import type { ProjectTotals } from "../../usage-payload";
import {
	nextProjectSort,
	PROJECT_TOP_N,
	type ProjectSort,
	projectCount,
	projectLabel,
	projectRows,
} from "./projects";
import {
	responseTiedProjects,
	tiedProjects,
	unlikeOrders,
	unlikeRankings,
} from "./projects.fixtures.js";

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

	it.each([
		["/home/me/code/app/.claude/worktrees/fix-1", "code/app"],
		["/home/me/code/app/.claude/worktrees/fix-2/packages/web", "code/app"],
		["/home/me/code/app/.claude/worktrees/fix-1/", "code/app"],
		["C:\\code\\app\\.claude\\worktrees\\fix-1", "code/app"],
		["C:\\code\\app\\.claude\\worktrees\\fix-1\\src", "code/app"],
		["/app/.claude/worktrees/x", "app"],
		["/home/me/code/app/.claude/worktrees/a/.claude/worktrees/b", "code/app"],
		["C:\\code\\app\\.claude/worktrees/x", "code/app"],
		["C:\\code/app/.claude\\worktrees\\x", "code/app"],
	])(
		"labels the Claude Code worktree folder %s as its repository, %s",
		(path, label) => {
			expect(projectLabel(path)).toBe(label);
		},
	);

	it.each([
		["/home/me/notes/worktrees/x", "worktrees/x"],
		["/home/me/code/app/worktrees/x", "worktrees/x"],
		["/home/me/.claude/notes/worktrees/x", "worktrees/x"],
		["/.claude/worktrees/x", "worktrees/x"],
		["/home/me/code/app/my.claude/worktrees/x", "worktrees/x"],
		["/home/me/code/app/.claude/worktrees-old/x", "worktrees-old/x"],
		["/home/me/code/app/.claude/worktrees", ".claude/worktrees"],
		["/home/me/code/app/.claude/worktrees/", ".claude/worktrees"],
	])(
		"labels %s as before, since it is no worktree under a repository: %s",
		(path, label) => {
			expect(projectLabel(path)).toBe(label);
		},
	);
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

// Twelve projects. The cheapest, w/p11, has the most tokens and the most responses, so a sort
// that is only the cost order read backwards would not put it first by tokens or responses.
const twelve = (): ProjectTotals[] =>
	Array.from({ length: 12 }, (_, i) =>
		total(`/w/p${String(i).padStart(2, "0")}`, 100 - i, {
			responses: i === 11 ? 500 : 20 - i,
			tokens: i === 11 ? 9_000_000 : 1_000 * (12 - i),
		}),
	);

const labels = (rows: { label: string }[]) => rows.map((row) => row.label);
const sum = (rows: ProjectTotalsLike[], key: keyof ProjectTotalsLike) =>
	rows.reduce((acc, row) => acc + row[key], 0);
type ProjectTotalsLike = Pick<
	ProjectTotals,
	"responses" | "tokens" | "notionalCost"
>;

describe("projectRows, everything shown", () => {
	it("has one row per label and no Other row", () => {
		const rows = projectRows(twelve(), { showAll: true });
		expect(rows).toHaveLength(12);
		expect(rows.some((row) => row.other)).toBe(false);
		expect(new Set(labels(rows)).size).toBe(12);
		expect(rows.every((row) => row.paths.length === 1)).toBe(true);
	});

	it("still merges folders that share a label", () => {
		const rows = projectRows(
			[total("/a/code/app", 2), total("/b/code/app", 1), total("/a/x", 5)],
			{ showAll: true },
		);
		expect(rows.map((row) => [row.label, row.paths.length])).toEqual([
			["a/x", 1],
			["code/app", 2],
		]);
	});

	it("gives shares that add up to 1 within rounding", () => {
		const rows = projectRows(twelve(), { showAll: true });
		const shares = rows.map((row) => row.share as number);
		expect(shares.every((share) => share > 0)).toBe(true);
		expect(shares.reduce((a, b) => a + b, 0)).toBeCloseTo(1, 10);
	});

	it("is the same rows in the same order as the folded view for the first N, by default", () => {
		const folded = projectRows(twelve());
		const all = projectRows(twelve(), { showAll: true });
		expect(labels(all).slice(0, PROJECT_TOP_N)).toEqual(
			labels(folded).slice(0, PROJECT_TOP_N),
		);
	});

	it("shows every row's figures, not only the first N", () => {
		const all = projectRows(twelve(), { showAll: true });
		const ninth = all.find((row) => row.label === "w/p08");
		expect(ninth).toMatchObject({
			notionalCost: 92,
			responses: 12,
			tokens: 4_000,
			other: false,
		});
	});
});

describe("projectRows, worktrees", () => {
	const withWorktrees = () => [
		total("/home/me/code/app", 1, { responses: 2, tokens: 10 }),
		total("/home/me/code/app/.claude/worktrees/a", 2, {
			responses: 3,
			tokens: 20,
		}),
		total("/home/me/code/app/.claude/worktrees/b", 4, {
			responses: 5,
			tokens: 40,
		}),
		total("/home/me/other/thing", 3),
	];

	it("merges a repository and its worktrees into one row with summed figures and every folder listed", () => {
		const rows = projectRows(withWorktrees());
		expect(rows.map((row) => row.label)).toEqual(["code/app", "other/thing"]);
		expect(rows[0]).toEqual({
			label: "code/app",
			paths: [
				"/home/me/code/app",
				"/home/me/code/app/.claude/worktrees/a",
				"/home/me/code/app/.claude/worktrees/b",
			],
			responses: 10,
			tokens: 70,
			notionalCost: 7,
			share: 0.7,
			other: false,
		});
		expect(rows[1]).toMatchObject({
			label: "other/thing",
			notionalCost: 3,
			share: 0.3,
		});
	});

	it("merges the worktrees of repositories that share a label across separators", () => {
		const [row, ...rest] = projectRows([
			total("/home/me/code/app/.claude/worktrees/a", 2),
			total("C:\\work\\code\\app\\.claude\\worktrees\\b", 1),
		]);
		expect(rest).toEqual([]);
		expect(row).toMatchObject({ label: "code/app", notionalCost: 3 });
		expect(row?.paths).toHaveLength(2);
	});

	it("counts the merged rows", () => {
		expect(projectCount(withWorktrees())).toBe(2);
	});
});

describe("projectCount", () => {
	it("counts labels, after merging folders", () => {
		expect(projectCount([])).toBe(0);
		expect(
			projectCount([total("/a/code/app", 1), total("/b/code/app", 1)]),
		).toBe(1);
		expect(projectCount(twelve())).toBe(12);
	});
});

describe("projectRows, sorted", () => {
	it.each([
		["Project", "label"],
		["Responses", "responses"],
		["Tokens", "tokens"],
		["Notional cost", "notionalCost"],
	] as const)(
		"orders every row by %s, in both directions, when each column ranks them differently",
		(_title, key) => {
			const rank = (direction: ProjectSort["direction"]) =>
				labels(
					projectRows(unlikeRankings(), {
						showAll: true,
						sort: { key, direction },
					}),
				);
			const largestFirst = unlikeOrders[key];
			// Project reads A to Z when ascending; the figures read largest first when descending.
			const [asc, desc] =
				key === "label"
					? [largestFirst, [...largestFirst].reverse()]
					: [[...largestFirst].reverse(), largestFirst];
			expect(rank("asc")).toEqual(asc);
			expect(rank("desc")).toEqual(desc);
		},
	);

	it("breaks a tie on Notional cost by label, A to Z, in either direction, whatever the tokens", () => {
		const rank = (direction: ProjectSort["direction"]) =>
			labels(
				projectRows(tiedProjects(), {
					showAll: true,
					sort: { key: "notionalCost", direction },
				}),
			);
		expect(rank("desc")).toEqual(["w/a", "w/b", "w/c", "w/d", "w/e"]);
		expect(rank("asc")).toEqual(["w/e", "w/b", "w/c", "w/d", "w/a"]);
	});

	it("breaks a tie on Responses by label, A to Z, in either direction, whatever the cost and tokens", () => {
		const rank = (direction: ProjectSort["direction"]) =>
			labels(
				projectRows(responseTiedProjects(), {
					showAll: true,
					sort: { key: "responses", direction },
				}),
			);
		expect(rank("desc")).toEqual(["w/a", "w/b", "w/c", "w/d", "w/e"]);
		expect(rank("asc")).toEqual(["w/e", "w/b", "w/c", "w/d", "w/a"]);
	});

	it("breaks a tie on Tokens by label, A to Z, in either direction, whatever the cost", () => {
		const tied = [
			total("/w/z", 5, { tokens: 7, responses: 3 }),
			total("/w/a", 1, { tokens: 7, responses: 2 }),
			total("/w/m", 9, { tokens: 1, responses: 1 }),
		];
		for (const direction of ["asc", "desc"] as const) {
			const ranked = labels(
				projectRows(tied, {
					showAll: true,
					sort: { key: "tokens", direction },
				}),
			);
			expect(ranked).toEqual(
				direction === "desc" ? ["w/a", "w/z", "w/m"] : ["w/m", "w/a", "w/z"],
			);
		}
	});

	it.each(["label", "responses", "tokens", "notionalCost"] as const)(
		"folded, keeps Other last when sorted by %s in either direction",
		(key) => {
			for (const direction of ["asc", "desc"] as const) {
				const rows = projectRows(twelve(), { sort: { key, direction } });
				expect(rows).toHaveLength(PROJECT_TOP_N + 1);
				expect(rows.at(-1)?.other).toBe(true);
				expect(rows.slice(0, -1).some((row) => row.other)).toBe(false);
			}
		},
	);

	it("folds the same eight costliest projects whatever the sort", () => {
		const costliest = labels(projectRows(twelve()).slice(0, PROJECT_TOP_N));
		for (const key of [
			"label",
			"responses",
			"tokens",
			"notionalCost",
		] as const) {
			const rows = projectRows(twelve(), {
				sort: { key, direction: "desc" },
			}).slice(0, -1);
			expect(labels(rows).sort()).toEqual([...costliest].sort());
		}
	});

	it("sorts the folded rows themselves, Other last", () => {
		const rows = projectRows(twelve(), {
			sort: { key: "tokens", direction: "desc" },
		});
		expect(labels(rows)).toEqual([
			"w/p00",
			"w/p01",
			"w/p02",
			"w/p03",
			"w/p04",
			"w/p05",
			"w/p06",
			"w/p07",
			"Other",
		]);
		expect(
			labels(
				projectRows(twelve(), {
					sort: { key: "label", direction: "desc" },
				}),
			),
		).toEqual([
			"w/p07",
			"w/p06",
			"w/p05",
			"w/p04",
			"w/p03",
			"w/p02",
			"w/p01",
			"w/p00",
			"Other",
		]);
	});

	it("keeps each row's share with it when the order changes", () => {
		const byLabel = (rows: ReturnType<typeof projectRows>) =>
			new Map(rows.map((row) => [row.label, row.share]));
		const base = byLabel(projectRows(twelve(), { showAll: true }));
		for (const key of [
			"label",
			"responses",
			"tokens",
			"notionalCost",
		] as const) {
			expect(
				byLabel(
					projectRows(twelve(), {
						showAll: true,
						sort: { key, direction: "asc" },
					}),
				),
			).toEqual(base);
		}
		const folded = projectRows(twelve(), {
			sort: { key: "tokens", direction: "asc" },
		});
		expect(folded.find((row) => row.label === "w/p00")?.share).toBe(
			base.get("w/p00"),
		);
		// 100 + ... + 89 = 1134; the tail is 92 + 91 + 90 + 89.
		expect(folded.at(-1)?.share).toBeCloseTo((92 + 91 + 90 + 89) / 1134, 10);
	});

	it("adds up to the window's totals folded or expanded, in any order", () => {
		const window = twelve();
		for (const showAll of [false, true]) {
			for (const key of [
				"label",
				"responses",
				"tokens",
				"notionalCost",
			] as const) {
				for (const direction of ["asc", "desc"] as const) {
					const rows = projectRows(window, {
						showAll,
						sort: { key, direction },
					});
					expect(sum(rows, "responses")).toBe(sum(window, "responses"));
					expect(sum(rows, "tokens")).toBe(sum(window, "tokens"));
					expect(sum(rows, "notionalCost")).toBe(sum(window, "notionalCost"));
				}
			}
		}
	});
});

describe("nextProjectSort", () => {
	it("sorts largest first on the first press, and A to Z for Project", () => {
		expect(nextProjectSort(null, "responses")).toEqual({
			key: "responses",
			direction: "desc",
		});
		expect(nextProjectSort(null, "tokens")).toEqual({
			key: "tokens",
			direction: "desc",
		});
		expect(nextProjectSort(null, "notionalCost")).toEqual({
			key: "notionalCost",
			direction: "desc",
		});
		expect(nextProjectSort(null, "label")).toEqual({
			key: "label",
			direction: "asc",
		});
	});

	it("reverses on the next press of the same header", () => {
		expect(
			nextProjectSort({ key: "tokens", direction: "desc" }, "tokens"),
		).toEqual({ key: "tokens", direction: "asc" });
		expect(
			nextProjectSort({ key: "tokens", direction: "asc" }, "tokens"),
		).toEqual({ key: "tokens", direction: "desc" });
		expect(
			nextProjectSort({ key: "label", direction: "asc" }, "label"),
		).toEqual({ key: "label", direction: "desc" });
	});

	it("starts a different header at its own first direction", () => {
		expect(
			nextProjectSort({ key: "tokens", direction: "asc" }, "label"),
		).toEqual({ key: "label", direction: "asc" });
		expect(
			nextProjectSort({ key: "label", direction: "desc" }, "responses"),
		).toEqual({ key: "responses", direction: "desc" });
	});
});
