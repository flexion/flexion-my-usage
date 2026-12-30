// Groups the Skills table's rows by namespace (myusage-gow.34). Skills named `ns:skill` that share
// the text before the first colon, when two or more do, collapse into one `ns:*` row. A name with
// no colon, one that starts with a colon, and a prefix with a single skill stay ordinary rows.
import type { SkillTotals } from "../../usage-payload";
import { nextSort, sortedBy, sortParam, type TableSort } from "./tableSort";

/** A skill inside a group: its full name, and the name without the prefix. */
export interface GroupMember extends SkillTotals {
	name: string;
}

export type SkillRow =
	| ({ kind: "skill" } & SkillTotals)
	| {
			kind: "group";
			prefix: string;
			invocations: number;
			responses: number;
			notionalCost: number;
			skills: GroupMember[];
	  };

type Figures = Pick<SkillTotals, "invocations" | "notionalCost">;
type SkillFigures = Figures & Pick<SkillTotals, "responses">;

// The data route's order (aggregate.ts): largest cost, then most invoked, then name.
const rankOrder = (a: Figures, b: Figures) =>
	b.notionalCost - a.notionalCost || b.invocations - a.invocations;

const label = (row: SkillRow) =>
	row.kind === "group" ? row.prefix : row.skill;

export function skillRows(bySkill: readonly SkillTotals[]): SkillRow[] {
	const sorted = [...bySkill].sort(
		(a, b) => rankOrder(a, b) || a.skill.localeCompare(b.skill),
	);
	const byPrefix = new Map<string, GroupMember[]>();
	const rows: SkillRow[] = [];
	for (const entry of sorted) {
		const colon = entry.skill.indexOf(":");
		if (colon <= 0) {
			rows.push({ kind: "skill", ...entry });
			continue;
		}
		const prefix = entry.skill.slice(0, colon);
		const members = byPrefix.get(prefix) ?? [];
		members.push({ ...entry, name: entry.skill.slice(colon + 1) });
		byPrefix.set(prefix, members);
	}
	for (const [prefix, skills] of byPrefix) {
		if (skills.length === 1) {
			const { name: _name, ...only } = skills[0] as GroupMember;
			rows.push({ kind: "skill", ...only });
			continue;
		}
		rows.push({
			kind: "group",
			prefix,
			invocations: skills.reduce((n, s) => n + s.invocations, 0),
			responses: skills.reduce((n, s) => n + s.responses, 0),
			notionalCost: skills.reduce((n, s) => n + s.notionalCost, 0),
			skills,
		});
	}
	return rows.sort(
		(a, b) => rankOrder(a, b) || label(a).localeCompare(label(b)),
	);
}

/** A column of the Skills table that can be sorted. */
export const SKILL_SORT_KEYS = [
	"skill",
	"invocations",
	"responses",
	"notionalCost",
] as const;

export type SkillSortKey = (typeof SKILL_SORT_KEYS)[number];

export type SkillSort = TableSort<SkillSortKey>;

/** The table's sort in the address: `skills=<column>.<asc|desc>`. */
export const SKILL_SORT_PARAM = sortParam("skills", SKILL_SORT_KEYS);

/** The sort a press of a header gives: Skill A to Z, figures largest first. */
export function nextSkillSort(
	current: SkillSort | null,
	key: SkillSortKey,
): SkillSort {
	return nextSort(current, key, key === "skill" ? "asc" : "desc");
}

/**
 * `rows` (from skillRows) in the order `sort` gives: a group by its summed figures or its prefix,
 * and the members of each group the same way. A tie keeps skillRows' order, whichever way the
 * column runs. Returns new rows; the figures are the ones given.
 */
export function sortSkillRows(
	rows: readonly SkillRow[],
	sort: SkillSort | null,
): SkillRow[] {
	const figures = {
		invocations: (row: SkillFigures) => row.invocations,
		responses: (row: SkillFigures) => row.responses,
		notionalCost: (row: SkillFigures) => row.notionalCost,
	};
	const sorted = sortedBy(rows, sort, { skill: label, ...figures });
	return sorted.map((row) =>
		row.kind === "group"
			? {
					...row,
					skills: sortedBy(row.skills, sort, {
						skill: (member) => member.name,
						...figures,
					}),
				}
			: row,
	);
}
