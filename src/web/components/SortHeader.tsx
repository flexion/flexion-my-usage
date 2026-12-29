// A column header that sorts its table when pressed (myusage-gow.54). Stub: the real header lands
// in the next stage.
import type { SortDirection } from "../lib/tableSort";

export function SortHeader({
	title,
	onSort,
	left = false,
}: {
	title: string;
	/** Which way the column is sorted; null when the table is not sorted by it. */
	direction: SortDirection | null;
	onSort: () => void;
	/** Text columns read left to right; figures sit on the right. */
	left?: boolean;
}) {
	return (
		<th style={{ textAlign: left ? "left" : "right" }}>
			<button type="button" onClick={onSort}>
				{title}
			</button>
		</th>
	);
}
