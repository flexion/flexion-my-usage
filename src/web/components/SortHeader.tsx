// A column header that sorts its table when pressed (myusage-gow.54): one native button, so Enter
// and Space press it, inside a th that carries aria-sort while the table is sorted by the column.
import type { CSSProperties } from "react";
import type { SortDirection } from "../lib/tableSort";

const TH: CSSProperties = {
	padding: "0.5rem 0.75rem",
	fontSize: "0.68rem",
	fontWeight: 600,
	letterSpacing: "0.06em",
	textTransform: "uppercase",
	color: "var(--color-text-subtle)",
	borderBottom: "1px solid var(--color-border)",
};

const SORT_BUTTON: CSSProperties = {
	// Reads as the header's own text; the browser's focus ring stays.
	padding: 0,
	border: 0,
	background: "transparent",
	font: "inherit",
	letterSpacing: "inherit",
	textTransform: "inherit",
	color: "inherit",
	cursor: "pointer",
	textDecoration: "underline dotted",
	textUnderlineOffset: "0.25em",
};

const ARIA_SORT = { asc: "ascending", desc: "descending" } as const;

export function SortHeader({
	title,
	direction,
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
		<th
			aria-sort={direction === null ? undefined : ARIA_SORT[direction]}
			style={{ ...TH, textAlign: left ? "left" : "right" }}
		>
			<button type="button" style={SORT_BUTTON} onClick={onSort}>
				{title}
				{direction === null ? null : (
					<span aria-hidden="true">{direction === "asc" ? " ▲" : " ▼"}</span>
				)}
			</button>
		</th>
	);
}
