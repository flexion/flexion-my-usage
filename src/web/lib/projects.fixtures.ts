// Test data for the Projects table's sort (shared by projects.test.ts and ProjectsSection.test.tsx).
// Every column ranks the rows differently, and none is another's reverse, so a sort that reads the
// wrong column, or a header wired to the wrong sort key, shows up as a different order.
import type { ProjectTotals } from "../../usage-payload";

const row = (
	letter: string,
	notionalCost: number,
	responses: number,
	tokens: number,
): ProjectTotals => ({
	project: `/w/${letter}`,
	responses,
	tokens,
	notionalCost,
});

/** Twelve projects, w/a to w/l, each column in its own order. */
export const unlikeRankings = (): ProjectTotals[] => [
	row("a", 25, 70, 4_000),
	row("b", 50, 10, 8_000),
	row("c", 10, 80, 12_000),
	row("d", 35, 20, 3_000),
	row("e", 60, 90, 7_000),
	row("f", 20, 30, 11_000),
	row("g", 45, 100, 2_000),
	row("h", 5, 40, 6_000),
	row("i", 30, 110, 10_000),
	row("j", 55, 50, 1_000),
	row("k", 15, 120, 5_000),
	row("l", 40, 60, 9_000),
];

/** The labels of `unlikeRankings`, in the order each column gives, largest first (A to Z for Project). */
export const unlikeOrders = {
	label: [
		"w/a",
		"w/b",
		"w/c",
		"w/d",
		"w/e",
		"w/f",
		"w/g",
		"w/h",
		"w/i",
		"w/j",
		"w/k",
		"w/l",
	],
	responses: [
		"w/k",
		"w/i",
		"w/g",
		"w/e",
		"w/c",
		"w/a",
		"w/l",
		"w/j",
		"w/h",
		"w/f",
		"w/d",
		"w/b",
	],
	tokens: [
		"w/c",
		"w/f",
		"w/i",
		"w/l",
		"w/b",
		"w/e",
		"w/h",
		"w/k",
		"w/a",
		"w/d",
		"w/g",
		"w/j",
	],
	notionalCost: [
		"w/e",
		"w/j",
		"w/b",
		"w/g",
		"w/l",
		"w/d",
		"w/i",
		"w/a",
		"w/f",
		"w/k",
		"w/c",
		"w/h",
	],
} as const;

/**
 * Projects that tie on one figure and differ on the others, listed out of A to Z order. Cost ties
 * (b, c, d at 10) and response ties (b, c, d at 2) both have tokens and the other figure running
 * against the label, so a tie left to the default order (cost, then tokens) reads wrong.
 */
export const tiedProjects = (): ProjectTotals[] => [
	row("d", 10, 2, 50),
	row("e", 3, 1, 1_000),
	row("b", 10, 2, 900),
	row("a", 20, 7, 1),
	row("c", 10, 2, 5),
];
