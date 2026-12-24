// @vitest-environment jsdom
import { cleanup, render, screen, within } from "@testing-library/react";
import { afterEach, describe, expect, it } from "vitest";
import { SectionNav } from "./SectionNav";

afterEach(cleanup);

const bar = () => screen.getByRole("navigation", { name: "Sections" });

describe("SectionNav", () => {
	it("links to every registry section, in registry order, each to its anchor", () => {
		render(<SectionNav />);
		expect(
			within(bar())
				.getAllByRole("link")
				.map((link) => [link.textContent, link.getAttribute("href")]),
		).toEqual([
			["Overview", "#overview"],
			["Daily cost", "#daily-cost"],
			["Distribution", "#distribution"],
			["By model", "#by-model"],
			["Needs pricing", "#needs-pricing"],
			["Projects", "#projects"],
			["Sessions", "#sessions"],
			["Efficiency", "#efficiency"],
			["Skills", "#skills"],
			["Response latency", "#latency"],
			["Export", "#export"],
		]);
	});

	it("sticks to the top of the page", () => {
		render(<SectionNav />);
		expect(bar().style.position).toBe("sticky");
		expect(bar().style.top).toBe("0px");
	});

	it("leaves room around the links so a focus ring at either end isn't cut off by the scroll area", () => {
		render(<SectionNav />);
		expect(bar().style.paddingLeft).not.toBe("0px");
		expect(bar().style.paddingRight).not.toBe("0px");
	});
});
