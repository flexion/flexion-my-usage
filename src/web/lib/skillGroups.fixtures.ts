// Test support for the Skills ordering (myusage-gow.54): the one set of skills the lib and the
// section tests both sort, so the two cannot drift apart.
import type { SkillTotals } from "../../usage-payload";

const skill = (
	name: string,
	invocations: number,
	responses: number,
	notionalCost: number,
): SkillTotals => ({ skill: name, invocations, responses, notionalCost });

/**
 * A group whose members are each small and whose sum is the largest, a plain skill bigger than
 * any member, a smaller group and a lone skill. Every column ranks them differently.
 */
export const SORTABLE_SKILLS: SkillTotals[] = [
	skill("pdf", 3, 12, 4.5),
	skill("plugin:review", 2, 6, 2.5),
	skill("plugin:lint", 1, 3, 2),
	skill("plugin:fmt", 4, 1, 0.5),
	skill("other:a", 1, 2, 0.75),
	skill("other:b", 1, 1, 0.25),
	skill("lonely", 2, 0, 0.4),
];
