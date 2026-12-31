// Projects for the window: which folders the usage came from, as the forked dashboard split cost
// by team. A project is the folder a response was made in, as Claude Code, Codex and opencode
// record it; only that path is read, never anything inside the folder. Each is shown by its last
// two path segments (the full path on hover; a Claude Code worktree is shown under its repository),
// the biggest few by notional cost, with the tail in one Other row that a button opens into every
// project. The Project, Responses, Tokens and Notional cost headers are buttons that sort the
// rows. Usage from a source that records no folder reads as "unknown".
import { type CSSProperties, useState } from "react";
import type { ProjectTotals } from "../../usage-payload";
import { Card } from "../components/Card";
import { SectionHeader } from "../components/SectionHeader";
import { SortHeader } from "../components/SortHeader";
import { TableScroller } from "../components/TableScroller";
import {
	formatCurrency,
	formatInt,
	formatPercent,
	formatTokens,
} from "../lib/formatters";
import {
	nextProjectSort,
	PROJECT_SORT_PARAM,
	PROJECT_TOP_N,
	type ProjectSortKey,
	projectCount,
	projectRows,
} from "../lib/projects";
import { sameSort } from "../lib/tableSort";
import { useUrlParam } from "../lib/useUrlParam";
import { SECTION_IDS } from "../sections";

const TH: CSSProperties = {
	padding: "0.5rem 0.75rem",
	fontSize: "0.68rem",
	fontWeight: 600,
	letterSpacing: "0.06em",
	textTransform: "uppercase",
	color: "var(--color-text-subtle)",
	borderBottom: "1px solid var(--color-border)",
	textAlign: "right",
};

const TD: CSSProperties = {
	padding: "0.55rem 0.75rem",
	borderBottom: "1px solid var(--color-border)",
	fontFamily: "var(--font-mono)",
	fontSize: "0.8125rem",
	textAlign: "right",
};

const NOTE: CSSProperties = {
	margin: "0.25rem 0 0",
	fontSize: "0.75rem",
	color: "var(--color-text-subtle)",
};

const TOGGLE: CSSProperties = {
	marginTop: "0.75rem",
	padding: "0.35rem 0.75rem",
	font: "inherit",
	fontSize: "0.8125rem",
	color: "var(--color-text)",
	background: "transparent",
	border: "1px solid var(--color-border)",
	borderRadius: "0.375rem",
	cursor: "pointer",
};

const COLUMNS: { key: ProjectSortKey; title: string; left?: boolean }[] = [
	{ key: "label", title: "Project", left: true },
	{ key: "responses", title: "Responses" },
	{ key: "tokens", title: "Tokens" },
	{ key: "notionalCost", title: "Notional cost" },
];

export function ProjectsSection({
	projects,
	windowLabel,
}: {
	/** Per folder, as the data route sends them (see aggregateProjects). */
	projects: ProjectTotals[];
	windowLabel: string;
}) {
	const [showAll, setShowAll] = useState(false);
	// The sort is in the address (myusage-gow.74), not state here: the dashboard is swapped for a
	// loading skeleton at every window or source pick, which unmounts this section. A press is the
	// same place drawn differently, so it rewrites the current history entry.
	const [sort, chooseSort] = useUrlParam(
		PROJECT_SORT_PARAM.read,
		PROJECT_SORT_PARAM.write,
		sameSort,
	);
	const rows = projectRows(projects, { showAll, sort });
	const count = projectCount(projects);
	return (
		<Card label="Projects" id={SECTION_IDS.projects}>
			<SectionHeader title="Projects" />
			{rows.length === 0 ? (
				<p style={NOTE}>No usage recorded in this window.</p>
			) : (
				<>
					<p style={NOTE}>
						{windowLabel}: usage by the folder it was made in, shown by the last
						two segments of its path (a Claude Code worktree is shown under its
						repository). Only the folder's path is read, never file contents. A
						model with no published price counts as $0 (see Needs pricing);
						usage from a source that records no folder is "unknown".
					</p>
					<TableScroller name="Usage by project">
						<table
							aria-label="Usage by project"
							style={{
								width: "100%",
								borderCollapse: "collapse",
							}}
						>
							<thead>
								<tr>
									{COLUMNS.map(({ key, title, left }) => (
										<SortHeader
											key={key}
											title={title}
											left={left}
											direction={sort?.key === key ? sort.direction : null}
											onSort={() =>
												chooseSort(nextProjectSort(sort, key), "replace")
											}
										/>
									))}
									<th style={TH}>Share</th>
								</tr>
							</thead>
							<tbody>
								{rows.map((row) => (
									<tr key={row.other ? "\u0000other" : row.label}>
										<td
											title={row.paths.join("\n")}
											style={{ ...TD, textAlign: "left" }}
										>
											{row.label}
										</td>
										<td style={TD}>{formatInt(row.responses)}</td>
										<td style={TD}>{formatTokens(row.tokens)}</td>
										<td style={TD}>{formatCurrency(row.notionalCost)}</td>
										<td style={TD}>{formatPercent(row.share)}</td>
									</tr>
								))}
							</tbody>
						</table>
					</TableScroller>
					{count > PROJECT_TOP_N ? (
						<button
							type="button"
							style={TOGGLE}
							aria-expanded={showAll}
							onClick={() => setShowAll(!showAll)}
						>
							{showAll
								? `Show top ${PROJECT_TOP_N}`
								: `Show all ${count} projects`}
						</button>
					) : null}
				</>
			)}
		</Card>
	);
}
