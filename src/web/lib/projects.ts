// The Projects section's rows: the payload's per-folder totals, labelled by the folder's last two
// segments (a Claude Code worktree by its repository's), merged where two folders share a label,
// and cut to the top few with the tail folded into one Other row. Plain data in, plain data out, like the other lib modules.
import type { ProjectTotals } from "../../usage-payload";
import { nextSort, sortParam, type TableSort } from "./tableSort";

/** Named rows before the rest fold into Other. */
export const PROJECT_TOP_N = 8;

/** How many trailing path segments name a project. */
const LABEL_SEGMENTS = 2;

/**
 * Where a Claude Code worktree's repository ends: the index of the first `.claude` segment that
 * has a repository segment before it and is followed by `worktrees` and a `<name>`, or -1.
 * Whole segments only, so "my.claude" or "worktrees-old" do not count.
 */
function worktreeStart(segments: string[]): number {
	return segments.findIndex(
		(segment, i) =>
			i > 0 &&
			segment === ".claude" &&
			segments[i + 1] === "worktrees" &&
			i + 2 < segments.length,
	);
}

/**
 * A folder's short name: its last two path segments joined by "/", e.g. "code/app" for
 * "/home/me/code/app". Reads both "/" and "\" as separators and ignores empty segments (a trailing
 * or doubled separator). A path with no segment, such as "/", is shown as it is. A Claude Code
 * worktree, at or below `<repo>/.claude/worktrees/<name>`, is named by its repository instead, so
 * a repository and its worktrees share one label.
 */
export function projectLabel(path: string): string {
	const segments = path.split(/[\\/]+/).filter((segment) => segment !== "");
	if (segments.length === 0) return path;
	const start = worktreeStart(segments);
	const named = start === -1 ? segments : segments.slice(0, start);
	return named.slice(-LABEL_SEGMENTS).join("/");
}

// Labels are plain strings on purpose, so the namespace is shared: a folder at the filesystem root
// named "unknown" or "Other" reads the same as the no-folder bucket or the tail row. The section
// keeps a real "/Other" apart from the tail row by its React key, not by the label.

/** One table row: a label with its figures, and its share of the window's notional cost. */
export interface ProjectRow {
	label: string;
	/** The full folder paths behind the label; empty for Other. */
	paths: string[];
	responses: number;
	tokens: number;
	notionalCost: number;
	/** Of the window's notional cost, or null when it had none to divide. */
	share: number | null;
	/** True for the row that holds the tail. */
	other: boolean;
}

type Figures = Pick<ProjectRow, "responses" | "tokens" | "notionalCost">;

function addTo(into: Figures, add: Figures): void {
	into.responses += add.responses;
	into.tokens += add.tokens;
	into.notionalCost += add.notionalCost;
}

/** A column the table can be sorted by. */
export const PROJECT_SORT_KEYS = [
	"label",
	"responses",
	"tokens",
	"notionalCost",
] as const;

export type ProjectSortKey = (typeof PROJECT_SORT_KEYS)[number];

export type ProjectSort = TableSort<ProjectSortKey>;

/** The table's sort in the address: `projects=<column>.<asc|desc>`. */
export const PROJECT_SORT_PARAM = sortParam("projects", PROJECT_SORT_KEYS);

/**
 * The sort a press of a header gives: the first press of a column sorts largest first (A to Z for
 * the project name), the next press of the same column reverses it. `current` is null while the
 * table is in its default order.
 */
export function nextProjectSort(
	current: ProjectSort | null,
	key: ProjectSortKey,
): ProjectSort {
	return nextSort(current, key, key === "label" ? "asc" : "desc");
}

export interface ProjectRowsOptions {
	/** Every project as its own row, with no Other row. Default: the top PROJECT_TOP_N and Other. */
	showAll?: boolean;
	/** Reorders the named rows, never moving Other from last. Default: by cost. */
	sort?: ProjectSort | null;
}

type Merged = Omit<ProjectRow, "share" | "other">;

function groupByLabel(projects: ProjectTotals[]): Map<string, Merged> {
	const byLabel = new Map<string, Merged>();
	for (const entry of projects) {
		const label = projectLabel(entry.project);
		let row = byLabel.get(label);
		if (!row) {
			row = { label, paths: [], responses: 0, tokens: 0, notionalCost: 0 };
			byLabel.set(label, row);
		}
		row.paths.push(entry.project);
		addTo(row, entry);
	}
	return byLabel;
}

/** How many projects the window has, after folders that share a label are merged. */
export function projectCount(projects: ProjectTotals[]): number {
	return groupByLabel(projects).size;
}

function compareBy(sort: ProjectSort) {
	const sign = sort.direction === "asc" ? 1 : -1;
	return (a: Merged, b: Merged) => {
		const primary =
			sort.key === "label"
				? a.label.localeCompare(b.label)
				: a[sort.key] - b[sort.key];
		// Ties read A to Z whichever way the column runs.
		return sign * primary || a.label.localeCompare(b.label);
	};
}

/**
 * Rows for the table: folders with the same label are one row, ranked by cost, then tokens, then
 * label. Unless `showAll`, everything past the first PROJECT_TOP_N is summed into a last Other row.
 * `sort` then reorders the named rows (those same rows, so the figures do not change); Other stays
 * last. Each share is of the whole window's cost, so it follows its row.
 */
export function projectRows(
	projects: ProjectTotals[],
	{ showAll = false, sort = null }: ProjectRowsOptions = {},
): ProjectRow[] {
	const ranked = [...groupByLabel(projects).values()].sort(
		(a, b) =>
			b.notionalCost - a.notionalCost ||
			b.tokens - a.tokens ||
			a.label.localeCompare(b.label),
	);
	const totalCost = ranked.reduce((sum, row) => sum + row.notionalCost, 0);
	const shareOf = (cost: number) => (totalCost > 0 ? cost / totalCost : null);
	const named = showAll ? ranked : ranked.slice(0, PROJECT_TOP_N);
	const tail = showAll ? [] : ranked.slice(PROJECT_TOP_N);
	if (sort) named.sort(compareBy(sort));
	const rows: ProjectRow[] = named.map((row) => ({
		...row,
		share: shareOf(row.notionalCost),
		other: false,
	}));
	if (tail.length > 0) {
		const other = { responses: 0, tokens: 0, notionalCost: 0 };
		for (const row of tail) addTo(other, row);
		rows.push({
			label: "Other",
			paths: [],
			...other,
			share: shareOf(other.notionalCost),
			other: true,
		});
	}
	return rows;
}
