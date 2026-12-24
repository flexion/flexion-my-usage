// The Projects section's rows: the payload's per-folder totals, labelled by the folder's last two
// segments, merged where two folders share a label, and cut to the top few with the tail folded
// into one Other row. Plain data in, plain data out, like the other lib modules.
import type { ProjectTotals } from "../../usage-payload";

/** Named rows before the rest fold into Other. */
export const PROJECT_TOP_N = 8;

/** How many trailing path segments name a project. */
const LABEL_SEGMENTS = 2;

/**
 * A folder's short name: its last two path segments joined by "/", e.g. "code/app" for
 * "/home/me/code/app". Reads both "/" and "\" as separators and ignores empty segments (a trailing
 * or doubled separator). A path with no segment, such as "/", is shown as it is.
 */
export function projectLabel(path: string): string {
	const segments = path.split(/[\\/]+/).filter((segment) => segment !== "");
	return segments.length === 0
		? path
		: segments.slice(-LABEL_SEGMENTS).join("/");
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

/**
 * Rows for the table: folders with the same label are one row, the rows are ordered by cost, then
 * tokens, then label, and everything past the first PROJECT_TOP_N is summed into a last Other row.
 */
export function projectRows(projects: ProjectTotals[]): ProjectRow[] {
	const byLabel = new Map<string, Omit<ProjectRow, "share" | "other">>();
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
	const ranked = [...byLabel.values()].sort(
		(a, b) =>
			b.notionalCost - a.notionalCost ||
			b.tokens - a.tokens ||
			a.label.localeCompare(b.label),
	);
	const totalCost = ranked.reduce((sum, row) => sum + row.notionalCost, 0);
	const shareOf = (cost: number) => (totalCost > 0 ? cost / totalCost : null);
	const rows: ProjectRow[] = ranked.slice(0, PROJECT_TOP_N).map((row) => ({
		...row,
		share: shareOf(row.notionalCost),
		other: false,
	}));
	const tail = ranked.slice(PROJECT_TOP_N);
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
