// @vitest-environment jsdom
// The small presentational pieces' remaining branches - the ones no section test reaches.
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { KpiCard } from "./KpiCard";
import { MeasureToggle } from "./MeasureToggle";
import { SectionHeader } from "./SectionHeader";
import { TrendBadge } from "./TrendBadge";

afterEach(cleanup);

describe("KpiCard", () => {
	it("omits the sub-line when there isn't one", () => {
		render(<KpiCard label="Responses" value="3" />);
		const card = screen.getByRole("region", { name: "Responses" });
		expect(card.textContent).toBe("Responses3");
	});
});

describe("KpiCard delta", () => {
	it("shows what it's given between the value and the sub-line", () => {
		render(
			<KpiCard
				label="Responses"
				value="3"
				delta={<b>+1</b>}
				sub="Last 7 days"
			/>,
		);
		expect(screen.getByRole("region", { name: "Responses" }).textContent).toBe(
			"Responses3+1Last 7 days",
		);
	});
});

describe("TrendBadge", () => {
	const badgeFor = (tone: "alert" | "good" | "neutral") => {
		render(
			<TrendBadge
				trend={{ direction: "up", percent: 12, tone }}
				comparedTo="previous 7 days"
			/>,
		);
		return screen.getByRole("img");
	};

	it("says what it compares against", () => {
		expect(badgeFor("neutral").textContent).toBe("▲ 12% vs previous 7 days");
	});

	it("draws an alert in the warning colour, in bold", () => {
		const badge = badgeFor("alert");
		expect(badge.style.color).toBe("var(--color-warning)");
		expect(badge.style.fontWeight).toBe("700");
	});

	it("draws good news in the success colour, not bold", () => {
		const badge = badgeFor("good");
		expect(badge.style.color).toBe("var(--color-success)");
		expect(badge.style.fontWeight).toBe("500");
	});

	it("draws a neutral change in the muted colour, not bold", () => {
		const badge = badgeFor("neutral");
		expect(badge.style.color).toBe("var(--color-text-muted)");
		expect(badge.style.fontWeight).toBe("500");
	});
});

describe("TrendBadge compact", () => {
	it("is the arrow and figure alone, still naming what it compares against to assistive tech", () => {
		render(
			<TrendBadge
				compact
				trend={{ direction: "down", percent: -12, tone: "good" }}
				comparedTo="previous 7 days"
			/>,
		);
		const badge = screen.getByRole("img");
		expect(badge.textContent).toBe("▼ 12%");
		expect(badge.getAttribute("aria-label")).toBe(
			"down 12% versus the previous 7 days",
		);
	});
});

describe("TrendBadge against yesterday by the same time", () => {
	it("says so in the visible text and in the spoken label", () => {
		render(
			<TrendBadge
				trend={{ direction: "down", percent: -85, tone: "good" }}
				comparedTo="yesterday by the same time"
			/>,
		);
		const badge = screen.getByRole("img");
		expect(badge.textContent).toBe("▼ 85% vs yesterday by the same time");
		expect(badge.getAttribute("aria-label")).toBe(
			"down 85% versus yesterday by the same time",
		);
	});
});

describe("SectionHeader", () => {
	it("renders the title alone when there's no caption", () => {
		render(<SectionHeader title="By Model" />);
		expect(
			screen.getByRole("heading", { name: "By Model" }).parentElement
				?.childElementCount,
		).toBe(1);
	});
});

describe("MeasureToggle", () => {
	it("marks the current option pressed and reports a click on another", () => {
		const onChange = vi.fn();
		render(
			<MeasureToggle
				label="Measure"
				value="cost"
				onChange={onChange}
				options={[
					{ value: "cost", label: "Cost" },
					{ value: "tokens", label: "Tokens" },
				]}
			/>,
		);
		expect(screen.getByRole("group", { name: "Measure" })).toBeTruthy();
		expect(
			screen.getByRole("button", { name: "Cost" }).getAttribute("aria-pressed"),
		).toBe("true");
		fireEvent.click(screen.getByRole("button", { name: "Tokens" }));
		expect(onChange).toHaveBeenCalledWith("tokens");
	});

	it("wraps its buttons onto a second row and never breaks a label across lines", () => {
		render(
			<MeasureToggle
				label="Measure"
				value="cost"
				onChange={() => {}}
				options={[
					{ value: "cost", label: "Cost" },
					{ value: "tokens", label: "Tokens" },
				]}
			/>,
		);
		expect(screen.getByRole("group", { name: "Measure" }).style.flexWrap).toBe(
			"wrap",
		);
		for (const button of screen.getAllByRole("button")) {
			expect(button.style.whiteSpace).toBe("nowrap");
		}
	});
});
