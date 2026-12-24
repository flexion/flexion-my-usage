// @vitest-environment jsdom
import { cleanup, render, screen, within } from "@testing-library/react";
import { afterEach, describe, expect, it } from "vitest";
import type { SkillsUsage, SkillTotals } from "../../usage-payload";
import { SkillsSection } from "./SkillsSection";

afterEach(cleanup);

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

describe("SkillsSection", () => {
	it("lists each skill with its invocations, responses and notional cost, in the order given", () => {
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
