// A chart's figures as a table, behind a native disclosure (myusage-gow.26): the text alternative
// to a drawing a screen reader can't read. <details> is keyboard-operable and announces its
// open/closed state with no script, and it keeps the table out of the way of everyone who has
// the chart. The first cell of each row names the row.
//
// The table is built, and its rows put on the page, only while the disclosure is open
// (myusage-gow.29): a closed <details> shows and announces nothing, and a year of days by fifteen
// models is some six thousand cells that a closed one has no use for.
import { type CSSProperties, useState } from "react";
import type { TextTable } from "../lib/chartSummary";

const CELL: CSSProperties = {
	padding: "0.3rem 0.75rem",
	borderBottom: "1px solid var(--color-border)",
	fontFamily: "var(--font-mono)",
	fontSize: "0.75rem",
	textAlign: "right",
	fontVariantNumeric: "tabular-nums",
};

const HEAD: CSSProperties = {
	...CELL,
	fontFamily: "var(--font-sans)",
	fontWeight: 600,
	color: "var(--color-text-subtle)",
};

const ROW_NAME: CSSProperties = {
	...CELL,
	textAlign: "left",
	fontWeight: 400,
	color: "var(--color-text-muted)",
};

export function ChartTable({
	title,
	table,
}: {
	/** The disclosure's label: names the chart, so each one on the page is distinct. */
	title: string;
	/** Builds the table; asked only while the disclosure is open. */
	table: () => TextTable;
}) {
	const [open, setOpen] = useState(false);
	return (
		<details
			style={{ marginTop: "0.5rem", fontSize: "0.75rem" }}
			onToggle={(event) => setOpen(event.currentTarget.open)}
		>
			<summary style={{ cursor: "pointer", color: "var(--color-text-muted)" }}>
				{title}
			</summary>
			{open && <OpenTable table={table()} />}
		</details>
	);
}

function OpenTable({ table }: { table: TextTable }) {
	return (
		<div style={{ overflowX: "auto", marginTop: "0.5rem" }}>
			<table style={{ width: "100%", borderCollapse: "collapse" }}>
				<thead>
					<tr>
						{table.head.map((cell, column) => (
							<th
								// biome-ignore lint/suspicious/noArrayIndexKey: columns are positional; two can share a name
								key={column}
								scope="col"
								style={column === 0 ? { ...HEAD, textAlign: "left" } : HEAD}
							>
								{cell}
							</th>
						))}
					</tr>
				</thead>
				<tbody>
					{table.rows.map((row, line) => (
						// biome-ignore lint/suspicious/noArrayIndexKey: rows are positional; two bins can print the same range
						<tr key={line}>
							{row.map((cell, column) =>
								column === 0 ? (
									<th key="name" scope="row" style={ROW_NAME}>
										{cell}
									</th>
								) : (
									// biome-ignore lint/suspicious/noArrayIndexKey: cells are positional
									<td key={column} style={CELL}>
										{cell}
									</td>
								),
							)}
						</tr>
					))}
				</tbody>
			</table>
		</div>
	);
}
