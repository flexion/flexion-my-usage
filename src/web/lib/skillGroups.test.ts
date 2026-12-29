import { describe, expect, it } from "vitest";
import type { SkillTotals } from "../../usage-payload";
import {
	nextSkillSort,
	type SkillSortKey,
	skillRows,
	sortSkillRows,
} from "./skillGroups";

const skill = (
	name: string,
	notionalCost: number,
	over: Partial<SkillTotals> = {},
): SkillTotals => ({
	skill: name,
	invocations: 1,
	responses: 1,
	notionalCost,
	...over,
});

/** Just the top-level rows' labels: a plain skill's name, a group's `prefix:*`. */
const labels = (rows: ReturnType<typeof skillRows>) =>
	rows.map((row) => (row.kind === "group" ? `${row.prefix}:*` : row.skill));

describe("skillRows", () => {
	it("has no rows for no skills", () => {
		expect(skillRows([])).toEqual([]);
	});

	it("collapses two skills sharing a prefix into one group, naming members without the prefix", () => {
		expect(
			skillRows([
				skill("plugin:review", 2, {
					invocations: 3,
					responses: 10,
				}),
				skill("plugin:lint", 1, { invocations: 2, responses: 4 }),
			]),
		).toEqual([
			{
				kind: "group",
				prefix: "plugin",
				invocations: 5,
				responses: 14,
				notionalCost: 3,
				skills: [
					{
						skill: "plugin:review",
						name: "review",
						invocations: 3,
						responses: 10,
						notionalCost: 2,
					},
					{
						skill: "plugin:lint",
						name: "lint",
						invocations: 2,
						responses: 4,
						notionalCost: 1,
					},
				],
			},
		]);
	});

	it("keeps a prefix with a single skill as an ordinary row", () => {
		expect(skillRows([skill("plugin:only", 1)])).toEqual([
			{
				kind: "skill",
				skill: "plugin:only",
				invocations: 1,
				responses: 1,
				notionalCost: 1,
			},
		]);
	});

	it("keeps a name with no colon as an ordinary row", () => {
		const rows = skillRows([skill("pdf", 2), skill("docx", 1)]);
		expect(rows.map((row) => row.kind)).toEqual(["skill", "skill"]);
		expect(labels(rows)).toEqual(["pdf", "docx"]);
	});

	it("keeps names that start with a colon as ordinary rows, even when two share the text after it", () => {
		const rows = skillRows([
			skill(":x", 2),
			skill(":x:y", 1),
			skill(":z", 0.5),
		]);
		expect(rows.map((row) => row.kind)).toEqual(["skill", "skill", "skill"]);
		expect(labels(rows)).toEqual([":x", ":x:y", ":z"]);
	});

	it("groups a name with two colons on the first one", () => {
		const rows = skillRows([
			skill("a:b:c", 2),
			skill("a:d", 1),
			skill("b:c", 0.5),
		]);
		expect(labels(rows)).toEqual(["a:*", "b:c"]);
		const group = rows[0];
		expect(group?.kind).toBe("group");
		if (group?.kind !== "group") return;
		expect(group.skills.map((s) => [s.skill, s.name])).toEqual([
			["a:b:c", "b:c"],
			["a:d", "d"],
		]);
	});

	it("keeps a skill named exactly the prefix apart from the group", () => {
		const rows = skillRows([skill("a", 5), skill("a:x", 2), skill("a:y", 1)]);
		expect(labels(rows)).toEqual(["a", "a:*"]);
		const group = rows[1];
		if (group?.kind !== "group") throw new Error("expected a group");
		expect(group.skills.map((s) => s.skill)).toEqual(["a:x", "a:y"]);
		expect(group.notionalCost).toBe(3);
	});

	it("makes a group's figures the sums of its members'", () => {
		const members = [
			skill("p:a", 0.5, { invocations: 7, responses: 11 }),
			skill("p:b", 0.25, { invocations: 1, responses: 0 }),
			skill("p:c", 0.125, { invocations: 2, responses: 5 }),
		];
		const [group] = skillRows(members);
		if (group?.kind !== "group") throw new Error("expected a group");
		expect(group.invocations).toBe(10);
		expect(group.responses).toBe(16);
		expect(group.notionalCost).toBe(0.875);
		expect(group.skills).toHaveLength(3);
	});

	it("ranks rows by notional cost, a group by its sum, largest first", () => {
		const rows = skillRows([
			skill("solo", 4),
			skill("big:a", 3),
			skill("big:b", 2.5),
			skill("small", 1),
			skill("mid:a", 0.5),
			skill("mid:b", 0.25),
		]);
		expect(labels(rows)).toEqual(["big:*", "solo", "small", "mid:*"]);
	});

	it("breaks a tie in cost by invocations, most-invoked first, then by name, a group by its prefix", () => {
		// In the data route's order: cost, then invocations, then name.
		const rows = skillRows([
			skill("alpha", 1, { invocations: 2 }),
			skill("zeta", 1, { invocations: 2 }),
			skill("beta:a", 0.5),
			skill("beta:b", 0.5),
		]);
		// The group ties alpha and zeta on cost (1) and invocations (2), so its prefix places it.
		expect(labels(rows)).toEqual(["alpha", "beta:*", "zeta"]);
	});

	it("ranks a group above a single skill of the same cost when it was invoked more", () => {
		const rows = skillRows([
			skill("solo", 1),
			skill("g:a", 0.5),
			skill("g:b", 0.5),
		]);
		expect(labels(rows)).toEqual(["g:*", "solo"]);
	});

	it("keeps skills of equal cost in the route's order: more invocations first, even when its name sorts later", () => {
		expect(
			labels(
				skillRows([
					skill("zip", 0, { invocations: 4 }),
					skill("alpha", 0, { invocations: 1 }),
				]),
			),
		).toEqual(["zip", "alpha"]);
	});

	it("orders the skills inside a group like the table's rows: cost, then invocations, then name", () => {
		const [group] = skillRows([
			skill("g:dear", 5),
			skill("g:busy", 2, { invocations: 3 }),
			skill("g:a", 2),
			skill("g:b", 2),
			skill("g:cheap", 1),
		]);
		if (group?.kind !== "group") throw new Error("expected a group");
		expect(group.skills.map((s) => s.name)).toEqual([
			"dear",
			"busy",
			"a",
			"b",
			"cheap",
		]);
	});

	it("totals across top-level rows the same as the ungrouped skills", () => {
		const input = [
			skill("pdf", 4.5, { invocations: 3, responses: 12 }),
			skill("p:a", 2.5, { invocations: 2, responses: 6 }),
			skill("p:b", 2, { invocations: 1, responses: 3 }),
			skill("q:x", 0.5, { invocations: 4, responses: 1 }),
			skill("lonely", 0.25, { invocations: 2, responses: 0 }),
		];
		const sum = (
			pick: (s: {
				invocations: number;
				responses: number;
				notionalCost: number;
			}) => number,
		) => skillRows(input).reduce((n, row) => n + pick(row), 0);
		expect(sum((r) => r.invocations)).toBe(12);
		expect(sum((r) => r.responses)).toBe(22);
		expect(sum((r) => r.notionalCost)).toBe(9.75);
	});

	it("does not change its input", () => {
		const input = [skill("b:y", 1), skill("b:x", 2)];
		const copy = structuredClone(input);
		skillRows(input);
		expect(input).toEqual(copy);
	});
});

// The table the section tests draw: a group whose members are each small but whose sum is the
// largest, a plain skill bigger than any member, and a second, smaller group.
const SORTABLE: SkillTotals[] = [
	skill("pdf", 4.5, { invocations: 3, responses: 12 }),
	skill("plugin:review", 2.5, { invocations: 2, responses: 6 }),
	skill("plugin:lint", 2, { invocations: 1, responses: 3 }),
	skill("plugin:fmt", 0.5, { invocations: 4, responses: 1 }),
	skill("other:a", 0.75, { invocations: 1, responses: 2 }),
	skill("other:b", 0.25, { invocations: 1, responses: 1 }),
	skill("lonely", 0.4, { invocations: 2, responses: 0 }),
];

/** A row's label, and for a group its members' short names in the order shown. */
const shape = (rows: ReturnType<typeof skillRows>) =>
	rows.map((row) =>
		row.kind === "group"
			? [`${row.prefix}:*`, ...row.skills.map((member) => member.name)]
			: row.skill,
	);

const sortedShape = (key: SkillSortKey, direction: "asc" | "desc") =>
	shape(sortSkillRows(skillRows(SORTABLE), { key, direction }));

describe("nextSkillSort", () => {
	it.each([
		["skill", "asc"],
		["invocations", "desc"],
		["responses", "desc"],
		["notionalCost", "desc"],
	] as const)(
		"runs %s %s on the first press: A to Z for the name, largest first for figures",
		(key, direction) => {
			expect(nextSkillSort(null, key)).toEqual({ key, direction });
		},
	);

	it("reverses on the next press of the same column, and starts another over", () => {
		expect(nextSkillSort({ key: "skill", direction: "asc" }, "skill")).toEqual({
			key: "skill",
			direction: "desc",
		});
		expect(
			nextSkillSort({ key: "responses", direction: "desc" }, "responses"),
		).toEqual({ key: "responses", direction: "asc" });
		expect(
			nextSkillSort({ key: "responses", direction: "asc" }, "skill"),
		).toEqual({ key: "skill", direction: "asc" });
		expect(
			nextSkillSort({ key: "skill", direction: "desc" }, "invocations"),
		).toEqual({ key: "invocations", direction: "desc" });
	});
});

describe("sortSkillRows", () => {
	it("keeps the cost order, groups and members alike, when there is no sort", () => {
		const rows = skillRows(SORTABLE);
		const out = sortSkillRows(rows, null);
		expect(shape(out)).toEqual([
			["plugin:*", "review", "lint", "fmt"],
			"pdf",
			["other:*", "a", "b"],
			"lonely",
		]);
		expect(out).not.toBe(rows);
	});

	it("sorts by cost, a group by the sum of its members, and its members among themselves", () => {
		expect(sortedShape("notionalCost", "desc")).toEqual([
			["plugin:*", "review", "lint", "fmt"],
			"pdf",
			["other:*", "a", "b"],
			"lonely",
		]);
		expect(sortedShape("notionalCost", "asc")).toEqual([
			"lonely",
			["other:*", "b", "a"],
			"pdf",
			["plugin:*", "fmt", "lint", "review"],
		]);
	});

	it("puts a group of small members first by cost when their sum is the largest", () => {
		const out = sortSkillRows(skillRows(SORTABLE), {
			key: "notionalCost",
			direction: "desc",
		});
		const first = out[0];
		expect(first?.kind).toBe("group");
		expect(first?.notionalCost).toBe(5);
		// Every member alone costs less than the plain skill that follows it.
		expect(
			first?.kind === "group" &&
				Math.max(...first.skills.map((m) => m.notionalCost)),
		).toBeLessThan(4.5);
	});

	it("sorts by invocations, with ties in the cost order", () => {
		// other and lonely are both 2 invocations: other costs more, so it stays first either way.
		expect(sortedShape("invocations", "desc")).toEqual([
			["plugin:*", "fmt", "review", "lint"],
			"pdf",
			["other:*", "a", "b"],
			"lonely",
		]);
		expect(sortedShape("invocations", "asc")).toEqual([
			["other:*", "a", "b"],
			"lonely",
			"pdf",
			["plugin:*", "lint", "review", "fmt"],
		]);
	});

	it("sorts by responses, a group by the sum of its members' responses", () => {
		expect(sortedShape("responses", "desc")).toEqual([
			"pdf",
			["plugin:*", "review", "lint", "fmt"],
			["other:*", "a", "b"],
			"lonely",
		]);
		expect(sortedShape("responses", "asc")).toEqual([
			"lonely",
			["other:*", "b", "a"],
			["plugin:*", "fmt", "lint", "review"],
			"pdf",
		]);
	});

	it("sorts by name, a group by its prefix and its members A to Z", () => {
		expect(sortedShape("skill", "asc")).toEqual([
			"lonely",
			["other:*", "a", "b"],
			"pdf",
			["plugin:*", "fmt", "lint", "review"],
		]);
		expect(sortedShape("skill", "desc")).toEqual([
			["plugin:*", "review", "lint", "fmt"],
			"pdf",
			["other:*", "b", "a"],
			"lonely",
		]);
	});

	it("keeps rows that tie in the cost order, whichever way the column runs", () => {
		const tied = [
			skill("a", 3, { responses: 5 }),
			skill("b", 2, { responses: 5 }),
			skill("g:x", 1.5, { responses: 2 }),
			skill("g:y", 1, { responses: 2 }),
			skill("c", 0.5, { responses: 5 }),
		];
		const rows = skillRows(tied);
		for (const direction of ["desc", "asc"] as const) {
			const out = sortSkillRows(rows, { key: "responses", direction });
			expect(shape(out).filter((row) => !Array.isArray(row))).toEqual([
				"a",
				"b",
				"c",
			]);
			const group = out.find((row) => row.kind === "group");
			expect(
				group?.kind === "group" && group.skills.map((m) => m.name),
			).toEqual(["x", "y"]);
		}
	});

	it("keeps every row and member once, with its own figures, and leaves the rows given alone", () => {
		const rows = skillRows(SORTABLE);
		const before = structuredClone(rows);
		const byLabel = (list: ReturnType<typeof skillRows>) =>
			Object.fromEntries(
				list.map((row) => [
					row.kind === "group" ? row.prefix : row.skill,
					row.kind === "group"
						? {
								...row,
								skills: [...row.skills].sort((a, b) =>
									a.skill.localeCompare(b.skill),
								),
							}
						: row,
				]),
			);
		for (const key of [
			"skill",
			"invocations",
			"responses",
			"notionalCost",
		] as const) {
			for (const direction of ["asc", "desc"] as const) {
				expect(byLabel(sortSkillRows(rows, { key, direction }))).toEqual(
					byLabel(before),
				);
			}
		}
		expect(rows).toEqual(before);
	});

	it("sorts no rows to none", () => {
		expect(sortSkillRows([], { key: "skill", direction: "asc" })).toEqual([]);
	});
});
