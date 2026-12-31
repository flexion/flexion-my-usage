// Skills for the window, ported from the forked dashboard's per-person Skills section: which
// named skills ran, how often, and what the responses inside them cost. A skill's responses are
// the ones after its call in the same turn (see sources/claude.ts), so the coverage line says
// how much of the window ran inside any skill. A window whose sources don't record skills (every
// one but Claude Code) says so, instead of a table of zeros that would read as "no skill ran".
import { type CSSProperties, useState } from "react";
import { type SkillsUsage, skillCoverage } from "../../usage-payload";
import { Card } from "../components/Card";
import { SectionHeader } from "../components/SectionHeader";
import { SortHeader } from "../components/SortHeader";
import { TableScroller } from "../components/TableScroller";
import { formatCurrency, formatInt, formatPercent } from "../lib/formatters";
import {
	nextSkillSort,
	SKILL_SORT_PARAM,
	type SkillSortKey,
	skillRows,
	sortSkillRows,
} from "../lib/skillGroups";
import { sameSort } from "../lib/tableSort";
import { useUrlParam } from "../lib/useUrlParam";
import { SECTION_IDS } from "../sections";

const COLUMNS: { key: SkillSortKey; title: string; left?: boolean }[] = [
	{ key: "skill", title: "Skill", left: true },
	{ key: "invocations", title: "Invocations" },
	{ key: "responses", title: "Responses" },
	{ key: "notionalCost", title: "Notional cost" },
];

const TD: CSSProperties = {
	padding: "0.55rem 0.75rem",
	borderBottom: "1px solid var(--color-border)",
	fontFamily: "var(--font-mono)",
	fontSize: "0.8125rem",
	textAlign: "right",
};

const GROUP_BUTTON: CSSProperties = {
	font: "inherit",
	color: "inherit",
	background: "none",
	border: 0,
	padding: 0,
	cursor: "pointer",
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
	const [open, setOpen] = useState<ReadonlySet<string>>(new Set());
	// The sort is in the address (myusage-gow.74), not state here: the dashboard is swapped for a
	// loading skeleton at every window or source pick, which unmounts this section. A press is the
	// same place drawn differently, so it rewrites the current history entry.
	const [sort, chooseSort] = useUrlParam(
		SKILL_SORT_PARAM.read,
		SKILL_SORT_PARAM.write,
		sameSort,
	);
	const toggle = (prefix: string) =>
		setOpen((now) => {
			const next = new Set(now);
			if (!next.delete(prefix)) next.add(prefix);
			return next;
		});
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
					<TableScroller name="Skill usage">
						<table
							aria-label="Skill usage"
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
												chooseSort(nextSkillSort(sort, key), "replace")
											}
										/>
									))}
								</tr>
							</thead>
							<tbody>
								{sortSkillRows(skillRows(skills.bySkill), sort).flatMap(
									(row) =>
										row.kind === "skill"
											? [
													<tr key={`skill:${row.skill}`}>
														<td style={{ ...TD, textAlign: "left" }}>
															{row.skill}
														</td>
														<Figures {...row} />
													</tr>,
												]
											: [
													<tr key={`group:${row.prefix}`}>
														<td style={{ ...TD, textAlign: "left" }}>
															<button
																type="button"
																style={GROUP_BUTTON}
																aria-expanded={open.has(row.prefix)}
																onClick={() => toggle(row.prefix)}
															>
																<span aria-hidden="true">
																	{open.has(row.prefix) ? "\u25be " : "\u25b8 "}
																</span>
																{row.prefix}:*
															</button>{" "}
															<span
																style={{ color: "var(--color-text-subtle)" }}
															>
																{row.skills.length} skills
															</span>
														</td>
														<Figures {...row} />
													</tr>,
													...(open.has(row.prefix) ? row.skills : []).map(
														(member) => (
															<tr key={`member:${member.skill}`}>
																<td
																	aria-label={member.skill}
																	style={{
																		...TD,
																		textAlign: "left",
																		paddingLeft: "2rem",
																	}}
																>
																	{member.name}
																</td>
																<Figures {...member} />
															</tr>
														),
													),
												],
								)}
							</tbody>
						</table>
					</TableScroller>
				</>
			)}
		</Card>
	);
}

function Figures({
	invocations,
	responses,
	notionalCost,
}: {
	invocations: number;
	responses: number;
	notionalCost: number;
}) {
	return (
		<>
			<td style={TD}>{formatInt(invocations)}</td>
			<td style={TD}>{formatInt(responses)}</td>
			<td style={TD}>{formatCurrency(notionalCost)}</td>
		</>
	);
}
