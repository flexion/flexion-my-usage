// @vitest-environment jsdom
import {
	act,
	cleanup,
	fireEvent,
	render,
	screen,
	within,
} from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { SkillsUsage, SkillTotals } from "../../usage-payload";
import { expectNoAxeViolations } from "../a11y.fixtures.js";
import { SORTABLE_SKILLS } from "../lib/skillGroups.fixtures.js";
import {
	DESKTOP,
	PHONE,
	restoreScreenWidthAfterEach,
	setScreenWidth,
} from "../screenWidth.fixtures.js";
import { pressKey } from "../sortPress.fixtures.js";
import { SkillsSection } from "./SkillsSection";

afterEach(cleanup);
// The sort is kept in the address (myusage-gow.74): every test starts from a bare one, on a fresh
// history entry, so a count of entries can see a push that a test earlier left room for.
beforeEach(() => {
	window.history.pushState(null, "", "/");
});
restoreScreenWidthAfterEach();

const skill = (
	over: Partial<SkillTotals> & { skill: string },
): SkillTotals => ({
	invocations: 1,
	responses: 0,
	notionalCost: 0,
	...over,
});

const renderSection = (skills: SkillsUsage, totalResponses?: number) =>
	render(
		<SkillsSection
			skills={skills}
			totalResponses={totalResponses ?? skills.reportingResponses}
			windowLabel="Last 30 days"
		/>,
	);

const section = () => screen.getByRole("region", { name: "Skills" });
// The header buttons sort; the buttons in the body are the group toggles.
const groupButton = (prefix: string) =>
	screen.getByRole("button", { name: new RegExp(`^${prefix}:\\*`) });
const tableBody = () => section().querySelector("tbody") as HTMLElement;

describe("SkillsSection", () => {
	it("lists each skill with its invocations, responses and notional cost, largest cost first", () => {
		renderSection({
			reportingResponses: 100,
			bySkill: [
				skill({
					skill: "pdf",
					invocations: 3,
					responses: 12,
					notionalCost: 4.5,
				}),
				skill({
					skill: "plugin:review",
					invocations: 1,
					responses: 2,
					notionalCost: 0.0045,
				}),
				skill({ skill: "lonely", invocations: 2 }),
			],
		});
		expect(screen.getByRole("heading", { name: "Skills" })).toBeTruthy();
		const rows = screen.getAllByRole("row");
		expect(
			within(rows[0] as HTMLElement)
				.getAllByRole("columnheader")
				.map((cell) => cell.textContent),
		).toEqual(["Skill", "Invocations", "Responses", "Notional cost"]);
		expect(
			rows.slice(1).map((row) =>
				within(row)
					.getAllByRole("cell")
					.map((cell) => cell.textContent),
			),
		).toEqual([
			["pdf", "3", "12", "$4.50"],
			["plugin:review", "1", "2", "$0.0045"],
			["lonely", "2", "0", "$0.00"],
		]);
	});

	it("says how many responses ran inside a skill, as a share of those it could tell", () => {
		renderSection({
			reportingResponses: 8,
			bySkill: [
				skill({ skill: "a", responses: 1 }),
				skill({ skill: "b", responses: 1 }),
			],
		});
		expect(section().textContent).toContain(
			"2 of 8 responses (25.0%) ran inside a skill",
		);
		expect(section().textContent).toContain("Last 30 days");
	});

	it("counts a thousand responses with separators", () => {
		renderSection({
			reportingResponses: 1_500,
			bySkill: [skill({ skill: "a", responses: 1_200 })],
		});
		expect(section().textContent).toContain("1,200 of 1,500 responses (80.0%)");
	});

	it("explains what a response inside a skill is, and that unpriced models count as $0", () => {
		renderSection({
			reportingResponses: 1,
			bySkill: [skill({ skill: "a", responses: 1 })],
		});
		expect(section().textContent).toContain(
			"after it was called, in the same turn",
		);
		expect(section().textContent).toContain("Needs pricing");
	});

	it("when only some of the window's responses come from sources that record skills, says the share is over those", () => {
		renderSection(
			{
				reportingResponses: 4,
				bySkill: [skill({ skill: "a", responses: 1 })],
			},
			10,
		);
		expect(section().textContent).toContain("1 of 4 responses (25.0%)");
		expect(section().textContent).toContain("4 of this window's 10 responses");
	});

	it("does not mention a partial basis when every response came from a recording source", () => {
		renderSection({
			reportingResponses: 4,
			bySkill: [skill({ skill: "a", responses: 1 })],
		});
		expect(section().textContent).not.toContain("this window's");
	});

	it("when no source in the window records skills, says so honestly and shows no table or percentage", () => {
		renderSection({ reportingResponses: 0, bySkill: [] }, 25);
		expect(screen.getByRole("heading", { name: "Skills" })).toBeTruthy();
		expect(section().textContent).toContain(
			"No source in this window records which skills ran",
		);
		expect(screen.queryByRole("table")).toBeNull();
		expect(section().textContent).not.toMatch(/%|NaN/);
	});

	it("when a source records skills but none ran, says that instead, with no table", () => {
		renderSection({ reportingResponses: 6, bySkill: [] });
		expect(section().textContent).toContain("No skills ran in this window");
		expect(section().textContent).not.toContain("records which skills ran");
		expect(screen.queryByRole("table")).toBeNull();
	});

	it("lists a skill that was invoked but had no responses inside it, rather than saying none ran", () => {
		renderSection({
			reportingResponses: 3,
			bySkill: [skill({ skill: "lonely", invocations: 1, responses: 0 })],
		});
		expect(
			within(screen.getAllByRole("row")[1] as HTMLElement)
				.getAllByRole("cell")
				.map((cell) => cell.textContent),
		).toEqual(["lonely", "1", "0", "$0.00"]);
		expect(section().textContent).toContain("0 of 3 responses (0.0%)");
		expect(section().textContent).not.toContain("No skills ran");
	});
});

// Skills that share a namespace (myusage-gow.34): two or more `ns:skill` names collapse into one
// `ns:*` row that expands. Fixtures here are this section's own, as the route sends them: every
// skill on its own row, largest notional cost first.
describe("SkillsSection, grouped by namespace", () => {
	const GROUPED: SkillsUsage = {
		reportingResponses: 100,
		bySkill: [
			skill({ skill: "pdf", invocations: 3, responses: 12, notionalCost: 4.5 }),
			skill({
				skill: "plugin:review",
				invocations: 2,
				responses: 6,
				notionalCost: 2.5,
			}),
			skill({
				skill: "plugin:lint",
				invocations: 1,
				responses: 3,
				notionalCost: 2,
			}),
			skill({
				skill: "other:a",
				invocations: 1,
				responses: 2,
				notionalCost: 0.75,
			}),
			skill({
				skill: "plugin:fmt",
				invocations: 4,
				responses: 1,
				notionalCost: 0.5,
			}),
			skill({
				skill: "lonely",
				invocations: 2,
				responses: 0,
				notionalCost: 0.4,
			}),
			skill({
				skill: "other:b",
				invocations: 1,
				responses: 1,
				notionalCost: 0.25,
			}),
		],
	};

	/** Each body row's cells, as text. */
	const bodyRows = () =>
		screen
			.getAllByRole("row")
			.slice(1)
			.map((row) =>
				within(row)
					.getAllByRole("cell")
					.map((cell) => cell.textContent ?? ""),
			);
	/** The three figures of each body row: invocations, responses, notional cost. */
	const figures = () => bodyRows().map((cells) => cells.slice(1));

	it("collapses skills sharing a namespace into one row with the count and the summed figures, ranked by that sum", () => {
		renderSection(GROUPED);
		expect(figures()).toEqual([
			["7", "10", "$5.00"],
			["3", "12", "$4.50"],
			["2", "3", "$1.00"],
			["2", "0", "$0.40"],
		]);
		const rows = bodyRows();
		expect(rows[0]?.[0]).toContain("plugin:*");
		expect(rows[0]?.[0]).toContain("3 skills");
		expect(rows[1]?.[0]).toBe("pdf");
		expect(rows[2]?.[0]).toContain("other:*");
		expect(rows[2]?.[0]).toContain("2 skills");
		expect(rows[3]?.[0]).toBe("lonely");
		expect(screen.queryByRole("cell", { name: "plugin:review" })).toBeNull();
	});

	it("starts collapsed, with a native button that carries aria-expanded", () => {
		renderSection(GROUPED);
		for (const prefix of ["plugin", "other"]) {
			const button = groupButton(prefix);
			// A real <button> is what makes Enter and Space press it.
			expect(button.tagName).toBe("BUTTON");
			expect(button.getAttribute("type")).toBe("button");
			expect(button.getAttribute("aria-expanded")).toBe("false");
			expect(button.hasAttribute("disabled")).toBe(false);
			button.focus();
			expect(document.activeElement).toBe(button);
		}
		expect(within(tableBody()).getAllByRole("button")).toHaveLength(2);
	});

	it("pressing the button reveals exactly its members, named without the prefix, with their own figures", () => {
		renderSection(GROUPED);
		const button = groupButton("plugin");
		fireEvent.click(button);
		expect(button.getAttribute("aria-expanded")).toBe("true");
		expect(groupButton("other").getAttribute("aria-expanded")).toBe("false");
		expect(bodyRows().map((cells) => cells[0])).toEqual([
			expect.stringContaining("plugin:*"),
			"review",
			"lint",
			"fmt",
			"pdf",
			expect.stringContaining("other:*"),
			"lonely",
		]);
		expect(figures().slice(0, 5)).toEqual([
			["7", "10", "$5.00"],
			["2", "6", "$2.50"],
			["1", "3", "$2.00"],
			["4", "1", "$0.50"],
			["3", "12", "$4.50"],
		]);
	});

	it("keeps each member's full name as its accessible name", () => {
		renderSection(GROUPED);
		fireEvent.click(groupButton("plugin"));
		expect(
			screen.getByRole("cell", { name: "plugin:review" }).textContent,
		).toBe("review");
		expect(screen.getByRole("cell", { name: "plugin:lint" }).textContent).toBe(
			"lint",
		);
		expect(screen.getByRole("cell", { name: "plugin:fmt" }).textContent).toBe(
			"fmt",
		);
	});

	it("pressing it again hides the members", () => {
		renderSection(GROUPED);
		const button = groupButton("plugin");
		fireEvent.click(button);
		fireEvent.click(button);
		expect(button.getAttribute("aria-expanded")).toBe("false");
		expect(screen.getAllByRole("row")).toHaveLength(5);
		expect(screen.queryByRole("cell", { name: "plugin:review" })).toBeNull();
	});

	it("expands one group without opening the other, and each opens on its own", () => {
		renderSection(GROUPED);
		fireEvent.click(groupButton("other"));
		expect(groupButton("plugin").getAttribute("aria-expanded")).toBe("false");
		expect(bodyRows().map((cells) => cells[0])).toEqual([
			expect.stringContaining("plugin:*"),
			"pdf",
			expect.stringContaining("other:*"),
			"a",
			"b",
			"lonely",
		]);
		fireEvent.click(groupButton("plugin"));
		expect(screen.getAllByRole("row")).toHaveLength(1 + 7 + 2);
	});

	it("a group's cost equals the sum of the member rows revealed, and the top-level rows add up to the ungrouped totals", () => {
		renderSection(GROUPED);
		const money = (text: string | undefined) => Number(text?.replace("$", ""));
		const topLevel = figures();
		const sum = (rows: string[][], at: number) =>
			rows.reduce((n, cells) => n + Number(cells[at]?.replace("$", "")), 0);
		// The ungrouped fixture's totals.
		expect(sum(topLevel, 0)).toBe(
			GROUPED.bySkill.reduce((n, s) => n + s.invocations, 0),
		);
		expect(sum(topLevel, 1)).toBe(
			GROUPED.bySkill.reduce((n, s) => n + s.responses, 0),
		);
		expect(sum(topLevel, 2)).toBeCloseTo(
			GROUPED.bySkill.reduce((n, s) => n + s.notionalCost, 0),
			10,
		);
		fireEvent.click(groupButton("plugin"));
		const [group, ...rest] = figures();
		const members = rest.slice(0, 3);
		expect(money(group?.[2])).toBeCloseTo(
			members.reduce((n, cells) => n + money(cells[2]), 0),
			10,
		);
		expect(Number(group?.[0])).toBe(
			members.reduce((n, cells) => n + Number(cells[0]), 0),
		);
		expect(Number(group?.[1])).toBe(
			members.reduce((n, cells) => n + Number(cells[1]), 0),
		);
	});

	it("does not change the coverage line, collapsed or expanded", () => {
		renderSection(GROUPED);
		const line = "25 of 100 responses (25.0%) ran inside a skill";
		expect(section().textContent).toContain(line);
		fireEvent.click(groupButton("plugin"));
		expect(section().textContent).toContain(line);
	});

	it("renders the same rows as before when no two skills share a prefix", () => {
		renderSection({
			reportingResponses: 10,
			bySkill: [
				skill({ skill: "pdf", invocations: 3, responses: 4, notionalCost: 3 }),
				skill({
					skill: "a:one",
					invocations: 1,
					responses: 2,
					notionalCost: 2,
				}),
				skill({
					skill: "b:two",
					invocations: 2,
					responses: 1,
					notionalCost: 1,
				}),
				skill({ skill: ":odd", invocations: 1 }),
			],
		});
		expect(bodyRows()).toEqual([
			["pdf", "3", "4", "$3.00"],
			["a:one", "1", "2", "$2.00"],
			["b:two", "2", "1", "$1.00"],
			[":odd", "1", "0", "$0.00"],
		]);
		expect(within(tableBody()).queryAllByRole("button")).toHaveLength(0);
		expect(section().querySelector("[aria-expanded]")).toBeNull();
	});

	it("keeps a skill named like the prefix apart from its group", () => {
		renderSection({
			reportingResponses: 10,
			bySkill: [
				skill({ skill: "a", invocations: 5, responses: 1, notionalCost: 4 }),
				skill({ skill: "a:x", invocations: 1, responses: 1, notionalCost: 2 }),
				skill({ skill: "a:y", invocations: 1, responses: 1, notionalCost: 1 }),
			],
		});
		expect(bodyRows().map((cells) => cells[0])).toEqual([
			"a",
			expect.stringContaining("a:*"),
		]);
		expect(figures()).toEqual([
			["5", "1", "$4.00"],
			["2", "2", "$3.00"],
		]);
		fireEvent.click(groupButton("a"));
		expect(bodyRows().map((cells) => cells[0])).toEqual([
			"a",
			expect.stringContaining("a:*"),
			"x",
			"y",
		]);
	});

	it("keeps skills of equal cost in the route's order, the more-invoked first even when its name sorts later", () => {
		renderSection({
			reportingResponses: 10,
			bySkill: [
				skill({ skill: "zip", invocations: 4 }),
				skill({ skill: "alpha", invocations: 1 }),
			],
		});
		expect(bodyRows()).toEqual([
			["zip", "4", "0", "$0.00"],
			["alpha", "1", "0", "$0.00"],
		]);
	});

	it("keeps its rows straight when a member shares a name with an ordinary skill or another group's key, across re-renders", () => {
		const errors = vi.spyOn(console, "error").mockImplementation(() => {});
		try {
			const before: SkillsUsage = {
				reportingResponses: 10,
				bySkill: [
					skill({ skill: "x", invocations: 1, notionalCost: 5 }),
					skill({ skill: "skill:x", invocations: 2, notionalCost: 2 }),
					skill({ skill: "skill:y", invocations: 3, notionalCost: 1 }),
				],
			};
			const after: SkillsUsage = {
				reportingResponses: 10,
				bySkill: [
					skill({ skill: "skill:x", invocations: 2, notionalCost: 9 }),
					skill({ skill: "skill:y", invocations: 3, notionalCost: 8 }),
					skill({ skill: "x", invocations: 1, notionalCost: 1 }),
				],
			};
			const view = renderSection(before);
			fireEvent.click(groupButton("skill"));
			// Ordinary x ranks first at $5; the group row ($3) follows, then its members.
			const expandedBefore = [
				["x", "1", "0", "$5.00"],
				[expect.stringContaining("skill:*"), "5", "0", "$3.00"],
				["x", "2", "0", "$2.00"],
				["y", "3", "0", "$1.00"],
			];
			expect(bodyRows()).toEqual(expandedBefore);
			const rerender = (skills: SkillsUsage) =>
				view.rerender(
					<SkillsSection
						skills={skills}
						totalResponses={skills.reportingResponses}
						windowLabel="Last 30 days"
					/>,
				);
			rerender(after);
			expect(bodyRows()).toEqual([
				[expect.stringContaining("skill:*"), "5", "0", "$17.00"],
				["x", "2", "0", "$9.00"],
				["y", "3", "0", "$8.00"],
				["x", "1", "0", "$1.00"],
			]);
			rerender(before);
			expect(bodyRows()).toEqual(expandedBefore);
			expect(errors).not.toHaveBeenCalled();
		} finally {
			errors.mockRestore();
		}
	});

	it("keeps a group and a skill whose names would make the same key apart", () => {
		const errors = vi.spyOn(console, "error").mockImplementation(() => {});
		try {
			const before: SkillsUsage = {
				reportingResponses: 10,
				bySkill: [
					skill({ skill: "group:foo", invocations: 1, notionalCost: 4 }),
					skill({ skill: "group:bar", invocations: 1, notionalCost: 3 }),
					skill({ skill: "foo:a", invocations: 1, notionalCost: 2 }),
					skill({ skill: "foo:b", invocations: 1, notionalCost: 1 }),
				],
			};
			const view = renderSection(before);
			fireEvent.click(groupButton("group"));
			fireEvent.click(groupButton("foo"));
			view.rerender(
				<SkillsSection
					skills={{
						...before,
						bySkill: before.bySkill.map((s) => ({
							...s,
							notionalCost: 5 - s.notionalCost,
						})),
					}}
					totalResponses={10}
					windowLabel="Last 30 days"
				/>,
			);
			expect(bodyRows().map((cells) => cells[0])).toEqual([
				expect.stringContaining("foo:*"),
				"b",
				"a",
				expect.stringContaining("group:*"),
				"bar",
				"foo",
			]);
			expect(errors).not.toHaveBeenCalled();
		} finally {
			errors.mockRestore();
		}
	});

	it("has no axe violation with a group collapsed", async () => {
		const view = renderSection(GROUPED);
		expect(groupButton("plugin").getAttribute("aria-expanded")).toBe("false");
		await expectNoAxeViolations(view.container);
	});

	it("has no axe violation with a group expanded", async () => {
		const view = renderSection(GROUPED);
		fireEvent.click(groupButton("plugin"));
		await expectNoAxeViolations(view.container);
	});
});

// See skillGroups.fixtures.ts: every column ranks these differently.
const SORTABLE: SkillsUsage = {
	reportingResponses: 100,
	bySkill: SORTABLE_SKILLS,
};

const SKILL_COLUMNS = ["Skill", "Invocations", "Responses", "Notional cost"];

const header = (name: string) =>
	within(section()).getByRole("columnheader", { name });
const sortButton = (name: string) =>
	within(header(name)).getByRole("button", { name });
const dataRows = () => screen.getAllByRole("row").slice(1);
/** A row's name: a plain skill's, a group's `prefix:*`, a member's short name. */
const names = () =>
	dataRows().map((row) => {
		const cell = within(row).getAllByRole("cell")[0] as HTMLElement;
		const button = within(cell).queryByRole("button");
		return button
			? (button.textContent ?? "").replace(/^[\u25b8\u25be]\s*/, "")
			: (cell.textContent ?? "");
	});
const figuresOf = () =>
	new Map(
		names().map((name, at) => [
			name,
			within(dataRows()[at] as HTMLElement)
				.getAllByRole("cell")
				.slice(1)
				.map((cell) => cell.textContent),
		]),
	);

describe("SkillsSection, sorting", () => {
	it("starts costliest first with no header sorted, groups above their skills", () => {
		renderSection(SORTABLE);
		expect(names()).toEqual(["plugin:*", "pdf", "other:*", "lonely"]);
		for (const cell of screen.getAllByRole("columnheader")) {
			expect(cell.getAttribute("aria-sort")).toBeNull();
		}
		fireEvent.click(groupButton("plugin"));
		expect(names()).toEqual([
			"plugin:*",
			"review",
			"lint",
			"fmt",
			"pdf",
			"other:*",
			"lonely",
		]);
	});

	it.each([
		["Skill", "ascending", ["lonely", "other:*", "pdf", "plugin:*"]],
		["Invocations", "descending", ["plugin:*", "pdf", "other:*", "lonely"]],
		["Responses", "descending", ["pdf", "plugin:*", "other:*", "lonely"]],
		["Notional cost", "descending", ["plugin:*", "pdf", "other:*", "lonely"]],
	] as const)(
		"sorts by %s on the first press, a group by its summed figures or prefix, ties in the cost order",
		(name, aria, expected) => {
			renderSection(SORTABLE);
			fireEvent.click(sortButton(name));
			expect(header(name).getAttribute("aria-sort")).toBe(aria);
			expect(names()).toEqual(expected);
		},
	);

	it("reverses Invocations on the next press", () => {
		renderSection(SORTABLE);
		fireEvent.click(sortButton("Invocations"));
		fireEvent.click(sortButton("Invocations"));
		expect(header("Invocations").getAttribute("aria-sort")).toBe("ascending");
		expect(names()).toEqual(["other:*", "lonely", "pdf", "plugin:*"]);
	});

	it("sorts a group by its summed cost, though each of its members costs less than the plain skill, and its members among themselves", () => {
		renderSection(SORTABLE);
		fireEvent.click(groupButton("plugin"));
		fireEvent.click(sortButton("Notional cost"));
		expect(names().slice(0, 4)).toEqual(["plugin:*", "review", "lint", "fmt"]);
		expect(names()[4]).toBe("pdf");
		fireEvent.click(sortButton("Notional cost"));
		expect(names()).toEqual([
			"lonely",
			"other:*",
			"pdf",
			"plugin:*",
			"fmt",
			"lint",
			"review",
		]);
	});

	it("orders an open group's skills by the sorted column too", () => {
		renderSection(SORTABLE);
		fireEvent.click(groupButton("plugin"));
		fireEvent.click(groupButton("other"));
		fireEvent.click(sortButton("Invocations"));
		expect(names()).toEqual([
			"plugin:*",
			"fmt",
			"review",
			"lint",
			"pdf",
			"other:*",
			"a",
			"b",
			"lonely",
		]);
		fireEvent.click(sortButton("Skill"));
		expect(names()).toEqual([
			"lonely",
			"other:*",
			"a",
			"b",
			"pdf",
			"plugin:*",
			"fmt",
			"lint",
			"review",
		]);
		fireEvent.click(sortButton("Skill"));
		expect(names()).toEqual([
			"plugin:*",
			"review",
			"lint",
			"fmt",
			"pdf",
			"other:*",
			"b",
			"a",
			"lonely",
		]);
	});

	it("keeps an open group open, and a closed one closed, across a re-sort, and toggling still works", () => {
		renderSection(SORTABLE);
		fireEvent.click(groupButton("plugin"));
		fireEvent.click(sortButton("Responses"));
		fireEvent.click(sortButton("Skill"));
		expect(groupButton("plugin").getAttribute("aria-expanded")).toBe("true");
		expect(groupButton("other").getAttribute("aria-expanded")).toBe("false");
		expect(names()).toContain("fmt");
		expect(names()).not.toContain("a");
		fireEvent.click(groupButton("plugin"));
		expect(names()).toEqual(["lonely", "other:*", "pdf", "plugin:*"]);
		expect(header("Skill").getAttribute("aria-sort")).toBe("ascending");
	});

	it("moves aria-sort to the header last pressed", () => {
		renderSection(SORTABLE);
		fireEvent.click(sortButton("Responses"));
		fireEvent.click(sortButton("Skill"));
		expect(header("Responses").getAttribute("aria-sort")).toBeNull();
		expect(header("Skill").getAttribute("aria-sort")).toBe("ascending");
		expect(sortButton("Skill").textContent).toContain("\u25B2");
		expect(sortButton("Responses").textContent).toBe("Responses");
	});

	it.each([
		["Enter", "Enter"],
		["Space", " "],
	] as const)("sorts with %s and keeps focus on the header", (_name, key) => {
		renderSection(SORTABLE);
		pressKey(sortButton("Responses"), key);
		expect(header("Responses").getAttribute("aria-sort")).toBe("descending");
		expect(names()[0]).toBe("pdf");
		expect(document.activeElement).toBe(sortButton("Responses"));
		pressKey(sortButton("Responses"), key);
		expect(header("Responses").getAttribute("aria-sort")).toBe("ascending");
		expect(names()[0]).toBe("lonely");
		expect(document.activeElement).toBe(sortButton("Responses"));
	});

	it("shows the same rows with the same figures in every order", () => {
		renderSection(SORTABLE);
		fireEvent.click(groupButton("plugin"));
		fireEvent.click(groupButton("other"));
		const before = figuresOf();
		expect(before.get("plugin:*")).toEqual(["7", "10", "$5.00"]);
		expect(before.get("fmt")).toEqual(["4", "1", "$0.50"]);
		for (const name of SKILL_COLUMNS) {
			for (let press = 0; press < 2; press += 1) {
				fireEvent.click(sortButton(name));
				expect(figuresOf()).toEqual(before);
				expect(names()).toHaveLength(9);
			}
		}
	});

	it("keeps a plain skill and a group with the same prefix in the cost order under the Skill sort", () => {
		renderSection({
			reportingResponses: 10,
			bySkill: [
				skill({ skill: "plugin:a", notionalCost: 3 }),
				skill({ skill: "plugin:b", notionalCost: 2 }),
				skill({ skill: "plugin", notionalCost: 1 }),
			],
		});
		expect(names()).toEqual(["plugin:*", "plugin"]);
		fireEvent.click(sortButton("Skill"));
		expect(names()).toEqual(["plugin:*", "plugin"]);
		fireEvent.click(sortButton("Skill"));
		expect(names()).toEqual(["plugin:*", "plugin"]);
	});

	it("has no axe violation with a column sorted, a group open or closed", async () => {
		const view = renderSection(SORTABLE);
		fireEvent.click(sortButton("Notional cost"));
		await expectNoAxeViolations(view.container);
		fireEvent.click(groupButton("plugin"));
		fireEvent.click(sortButton("Skill"));
		await expectNoAxeViolations(view.container);
	}, 20_000);
});

describe("SkillsSection, narrow screens", () => {
	const scroller = () =>
		screen.getByRole("region", { name: "Skill usage, scrollable" });

	it("sits its table in a sideways scroller named for the table", () => {
		renderSection({
			reportingResponses: 10,
			bySkill: [skill({ skill: "pdf", responses: 2 })],
		});
		expect(scroller().style.overflowX).toBe("auto");
		expect(
			within(scroller()).getByRole("table", { name: "Skill usage" }),
		).toBeTruthy();
	});

	it.each([
		["a phone's", "0", PHONE],
		["a desktop's", null, DESKTOP],
	])("%s width gives the scroller tabindex %s", (_screen, tabindex, width) => {
		setScreenWidth(width);
		renderSection({
			reportingResponses: 10,
			bySkill: [skill({ skill: "pdf", responses: 2 })],
		});
		expect(scroller().getAttribute("tabindex")).toBe(tabindex);
	});

	it("has no axe violation on a phone, with the scroller a tab stop", async () => {
		setScreenWidth(PHONE);
		const view = renderSection({
			reportingResponses: 10,
			bySkill: [skill({ skill: "pdf", responses: 2 })],
		});
		await expectNoAxeViolations(view.container);
	}, 20_000);
});

// The table's sort is kept in the address (myusage-gow.74), as `skills=<column>.<asc|desc>`, so a
// pick of another window or source (which unmounts the section), a refresh and a reload keep it.
describe("SkillsSection: the sort kept in the address", () => {
	const at = (search: string) =>
		window.history.replaceState(null, "", `/${search}`);
	const popstate = () =>
		act(() => {
			window.dispatchEvent(new PopStateEvent("popstate"));
		});

	it("opens sorted as the address says: aria-sort on the header and the rows in that order", () => {
		at("?skills=invocations.desc");
		renderSection(SORTABLE);
		expect(header("Invocations").getAttribute("aria-sort")).toBe("descending");
		expect(names()).toEqual(["plugin:*", "pdf", "other:*", "lonely"]);
		cleanup();
		at("?skills=invocations.asc");
		renderSection(SORTABLE);
		expect(header("Invocations").getAttribute("aria-sort")).toBe("ascending");
		expect(names()).toEqual(["other:*", "lonely", "pdf", "plugin:*"]);
	});

	it("a press writes the sort on the same history entry, and every other parameter stays", () => {
		at("?window=7d&source=claude&keep=1#skills");
		renderSection(SORTABLE);
		const entries = window.history.length;
		fireEvent.click(sortButton("Invocations"));
		expect(window.location.search).toBe(
			"?window=7d&source=claude&keep=1&skills=invocations.desc",
		);
		expect(window.location.hash).toBe("#skills");
		expect(window.history.length).toBe(entries);
		expect(names()).toEqual(["plugin:*", "pdf", "other:*", "lonely"]);
		fireEvent.click(sortButton("Invocations"));
		expect(window.location.search).toBe(
			"?window=7d&source=claude&keep=1&skills=invocations.asc",
		);
		expect(window.history.length).toBe(entries);
		expect(header("Invocations").getAttribute("aria-sort")).toBe("ascending");
		expect(names()).toEqual(["other:*", "lonely", "pdf", "plugin:*"]);
	});

	it("a press leaves another table's sort in the address", () => {
		at("?projects=tokens.desc");
		renderSection(SORTABLE);
		fireEvent.click(sortButton("Invocations"));
		expect(window.location.search).toBe(
			"?projects=tokens.desc&skills=invocations.desc",
		);
	});

	it("the default order writes no parameter: the bare address stays bare", () => {
		renderSection(SORTABLE);
		expect(window.location.search).toBe("");
		expect(names()).toEqual(["plugin:*", "pdf", "other:*", "lonely"]);
		for (const cell of screen.getAllByRole("columnheader")) {
			expect(cell.getAttribute("aria-sort")).toBeNull();
		}
	});

	it("a popstate alone reorders the rows and moves aria-sort", () => {
		renderSection(SORTABLE);
		expect(names()).toEqual(["plugin:*", "pdf", "other:*", "lonely"]);
		at("?skills=invocations.desc");
		popstate();
		expect(header("Invocations").getAttribute("aria-sort")).toBe("descending");
		expect(names()).toEqual(["plugin:*", "pdf", "other:*", "lonely"]);
		at("?skills=invocations.asc");
		popstate();
		expect(header("Invocations").getAttribute("aria-sort")).toBe("ascending");
		expect(names()).toEqual(["other:*", "lonely", "pdf", "plugin:*"]);
		at("");
		popstate();
		expect(header("Invocations").getAttribute("aria-sort")).toBeNull();
		expect(names()).toEqual(["plugin:*", "pdf", "other:*", "lonely"]);
	});

	it.each([
		"?skills=bogus.desc",
		"?skills=invocations.up",
		"?skills=invocations",
		"?skills=",
	])(
		"%s opens in the default order, with no header sorted, and leaves the address alone",
		(search) => {
			at(`${search}&window=7d`);
			const entries = window.history.length;
			renderSection(SORTABLE);
			expect(names()).toEqual(["plugin:*", "pdf", "other:*", "lonely"]);
			for (const cell of screen.getAllByRole("columnheader")) {
				expect(cell.getAttribute("aria-sort")).toBeNull();
			}
			expect(window.location.search).toBe(`${search}&window=7d`);
			expect(window.history.length).toBe(entries);
		},
	);

	it("a section mounted afresh (as the dashboard is at every window pick) opens on the sort chosen", () => {
		const first = renderSection(SORTABLE);
		fireEvent.click(sortButton("Invocations"));
		first.unmount();
		renderSection(SORTABLE);
		expect(header("Invocations").getAttribute("aria-sort")).toBe("descending");
		expect(names()).toEqual(["plugin:*", "pdf", "other:*", "lonely"]);
	});
});
