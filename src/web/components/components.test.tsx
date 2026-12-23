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
	it("draws nothing for a trend with nothing to say", () => {
		const { container } = render(
			<TrendBadge
				trend={{ direction: "none", percent: null, tone: "neutral" }}
				comparedTo="previous 7 days"
			/>,
		);
		expect(container.childElementCount).toBe(0);
	});

	it("carries the tone and direction on the element, and says what it compares against", () => {
		render(
			<TrendBadge
				trend={{ direction: "up", percent: 12, tone: "alert" }}
				comparedTo="previous 7 days"
			/>,
		);
		const badge = screen.getByRole("img");
		expect(badge.getAttribute("data-tone")).toBe("alert");
		expect(badge.getAttribute("data-direction")).toBe("up");
		expect(badge.textContent).toBe("▲ 12% vs previous 7 days");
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
});
