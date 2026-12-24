// Skills for the window, ported from the forked dashboard's per-person Skills section: which
// named skills ran, how often, and what the responses inside them cost. A skill's responses are
// the ones after its call in the same turn (see sources/claude.ts), so the coverage line says
// how much of the window ran inside any skill. A window whose sources don't record skills (every
// one but Claude Code) says so, instead of a table of zeros that would read as "no skill ran".
import type { CSSProperties } from "react";
import { type SkillsUsage, skillCoverage } from "../../usage-payload";
import { Card } from "../components/Card";
import { SectionHeader } from "../components/SectionHeader";
import { formatCurrency, formatInt, formatPercent } from "../lib/formatters";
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

export function SkillsSection({
	skills,
	totalResponses,
	windowLabel,
}: {
	skills: SkillsUsage;
	/** Every response in the window, from all sources, to say when coverage is over only some. */
	totalResponses: number;
	windowLabel: string;
}) {
	const coverage = skillCoverage(skills);
	const inside = skills.bySkill.reduce((n, entry) => n + entry.responses, 0);
	return (
		<Card label="Skills" id={SECTION_IDS.skills}>
			<SectionHeader title="Skills" />
			{coverage === null ? (
				<p style={NOTE}>
					No source in this window records which skills ran, so there is nothing
					to show. Claude Code transcripts do.
				</p>
			) : skills.bySkill.length === 0 ? (
				<p style={NOTE}>No skills ran in this window.</p>
			) : (
				<>
					<p style={NOTE}>
						{windowLabel}: {formatInt(inside)} of{" "}
						{formatInt(skills.reportingResponses)} responses (
						{formatPercent(coverage)}) ran inside a skill.
						{skills.reportingResponses < totalResponses
							? ` Only ${formatInt(skills.reportingResponses)} of this window's ${formatInt(totalResponses)} responses come from a source that records skills.`
							: ""}
					</p>
					<p style={NOTE}>
						A skill's responses are the responses after it was called, in the
						same turn; its cost is theirs. A model with no published price
						counts as $0 (see Needs pricing).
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
								<th style={{ ...TH, textAlign: "left" }}>Skill</th>
								<th style={TH}>Invocations</th>
								<th style={TH}>Responses</th>
								<th style={TH}>Notional cost</th>
							</tr>
						</thead>
						<tbody>
							{skills.bySkill.map((entry) => (
								<tr key={entry.skill}>
									<td style={{ ...TD, textAlign: "left" }}>{entry.skill}</td>
									<td style={TD}>{formatInt(entry.invocations)}</td>
									<td style={TD}>{formatInt(entry.responses)}</td>
									<td style={TD}>{formatCurrency(entry.notionalCost)}</td>
								</tr>
							))}
						</tbody>
					</table>
				</>
			)}
		</Card>
	);
}
