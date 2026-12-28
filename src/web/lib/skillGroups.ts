// Groups the Skills table's rows by namespace (myusage-gow.34). Skills named `ns:skill` that share
// the text before the first colon, when two or more do, collapse into one `ns:*` row. A name with
// no colon, one that starts with a colon, and a prefix with a single skill stay ordinary rows.
import type { SkillTotals } from "../../usage-payload";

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
