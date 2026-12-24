// @vitest-environment jsdom
import { cleanup, render, screen, within } from "@testing-library/react";
import { afterEach, describe, expect, it } from "vitest";
import { SectionNav } from "./SectionNav";

afterEach(cleanup);

const linkNames = () =>
	within(screen.getByRole("navigation", { name: "Sections" }))
		.getAllByRole("link")
		.map((link) => [link.textContent, link.getAttribute("href")]);

describe("SectionNav", () => {
	it("lists the registry's sections that are on the page, in registry order, each linking to its anchor", () => {
		// The page holds them in a different order than the registry: the nav follows the registry.
		render(
			<>
				<SectionNav />
				<section id="efficiency" />
				<section id="by-model" />
				<section id="overview" />
			</>,
		);
		expect(linkNames()).toEqual([
			["Overview", "#overview"],
			["By model", "#by-model"],
			["Efficiency", "#efficiency"],
		]);
	});

	it("leaves out a section that is not on the page", () => {
		render(
			<>
				<SectionNav />
				<section id="daily-cost" />
			</>,
		);
		expect(linkNames()).toEqual([["Daily cost", "#daily-cost"]]);
	});

	it("renders no bar at all when none of the sections exist", () => {
		render(<SectionNav />);
		expect(screen.queryByRole("navigation")).toBeNull();
	});

	it("sticks to the top of the page", () => {
		render(
			<>
				<SectionNav />
				<section id="overview" />
			</>,
		);
		const bar = screen.getByRole("navigation", { name: "Sections" });
		expect(bar.style.position).toBe("sticky");
		expect(bar.style.top).toBe("0px");
	});

	it("follows the sections it is given instead of the registry", () => {
		render(
			<>
				<SectionNav sections={[{ id: "extra", label: "Extra" }]} />
				<section id="extra" />
				<section id="overview" />
			</>,
		);
		expect(linkNames()).toEqual([["Extra", "#extra"]]);
	});

	it("picks up a section that appears on a later render, and drops one that goes", () => {
		const page = (ids: string[]) => (
			<>
				<SectionNav />
				{ids.map((id) => (
					<section key={id} id={id} />
				))}
			</>
		);
		const { rerender } = render(page(["overview"]));
		expect(linkNames()).toEqual([["Overview", "#overview"]]);
		rerender(page(["overview", "efficiency"]));
		expect(linkNames()).toEqual([
			["Overview", "#overview"],
			["Efficiency", "#efficiency"],
		]);
		rerender(page(["efficiency"]));
		expect(linkNames()).toEqual([["Efficiency", "#efficiency"]]);
	});
});
