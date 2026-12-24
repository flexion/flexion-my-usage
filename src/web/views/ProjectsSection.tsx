// Projects for the window: which folders the usage came from, as the forked dashboard split cost
// by team. A project is the folder a response was made in, as Claude Code, Codex and opencode
// record it; only that path is read, never anything inside the folder. Each is shown by its last
// two path segments (the full path on hover), the biggest few by notional cost, with the tail in
// one Other row. Usage from a source that records no folder reads as "unknown".
import type { CSSProperties } from "react";
import type { ProjectTotals } from "../../usage-payload";
import { Card } from "../components/Card";
import { SectionHeader } from "../components/SectionHeader";
import {
	formatCurrency,
	formatInt,
	formatPercent,
	formatTokens,
} from "../lib/formatters";
import { projectRows } from "../lib/projects";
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

export function ProjectsSection({
	projects,
	windowLabel,
}: {
	/** Per folder, as the data route sends them (see aggregateProjects). */
	projects: ProjectTotals[];
	windowLabel: string;
}) {
	const rows = projectRows(projects);
	return (
		<Card label="Projects" id={SECTION_IDS.projects}>
			<SectionHeader title="Projects" />
			{rows.length === 0 ? (
				<p style={NOTE}>No usage recorded in this window.</p>
			) : (
				<>
					<p style={NOTE}>
						{windowLabel}: usage by the folder it was made in, shown by the last
						two segments of its path. Only the folder's path is read, never file
						contents. A model with no published price counts as $0 (see Needs
						pricing); usage from a source that records no folder is "unknown".
					</p>
					<table
						style={{
							width: "100%",
							borderCollapse: "collapse",
							marginTop: "0.75rem",
						}}
					>
						<thead>
							<tr>
								<th style={{ ...TH, textAlign: "left" }}>Project</th>
								<th style={TH}>Responses</th>
								<th style={TH}>Tokens</th>
								<th style={TH}>Notional cost</th>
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
				</>
			)}
		</Card>
	);
}
