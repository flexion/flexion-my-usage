// @vitest-environment jsdom
import { act, cleanup, render, screen, within } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { expectNoAxeViolations } from "../a11y.fixtures.js";
import { SECTIONS } from "../sections";
import type {
	SectionObserver,
	SectionObserverEntry,
} from "../lib/sectionInView";
import { SectionNav } from "./SectionNav";

// jsdom has no IntersectionObserver (and no layout to feed one), so the nav takes its observer
// through a seam. This stand-in records what it was asked to watch and lets a test report which
// sections are in view, the way the browser would on scrolling.
class FakeObserver implements SectionObserver {
	static made: FakeObserver[] = [];
	observed: Element[] = [];
	disconnected = false;
	constructor(
		private readonly callback: (entries: SectionObserverEntry[]) => void,
		readonly options?: { rootMargin?: string },
	) {
		FakeObserver.made.push(this);
	}
	observe(element: Element) {
		this.observed.push(element);
	}
	disconnect() {
		this.disconnected = true;
	}
	/** Reports each id as having entered (true) or left (false) the strip under the bar. */
	report(...changes: [id: string, isIntersecting: boolean][]) {
		act(() =>
			this.callback(
				changes.map(([id, isIntersecting]) => ({
					target: document.getElementById(id) as Element,
					isIntersecting,
				})),
			),
		);
	}
}

const ids = SECTIONS.map(({ id }) => id);

function addSections(these: readonly string[] = ids) {
	for (const id of these) {
		const el = document.createElement("section");
		el.id = id;
		document.body.append(el);
	}
}

beforeEach(() => {
	FakeObserver.made = [];
	addSections();
});
afterEach(() => {
	cleanup();
	vi.unstubAllGlobals();
	document.body.replaceChildren();
});

const bar = () => screen.getByRole("navigation", { name: "Sections" });
const links = () => within(bar()).getAllByRole("link");
const current = () =>
	links()
		.filter((link) => link.hasAttribute("aria-current"))
		.map((link) => link.textContent);
const observer = () => FakeObserver.made[0] as FakeObserver;

describe("SectionNav", () => {
	it("links to every registry section, in registry order, each to its anchor", () => {
		render(<SectionNav observer={FakeObserver} />);
		expect(
			links().map((link) => [link.textContent, link.getAttribute("href")]),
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
		render(<SectionNav observer={FakeObserver} />);
		expect(bar().style.position).toBe("sticky");
		expect(bar().style.top).toBe("0px");
	});

	it("leaves room around the links so a focus ring at either end isn't cut off by the scroll area", () => {
		render(<SectionNav observer={FakeObserver} />);
		expect(bar().style.paddingLeft).not.toBe("0px");
		expect(bar().style.paddingRight).not.toBe("0px");
	});
});

describe("SectionNav: the section in view", () => {
	it("marks the first link before anything has been reported", () => {
		render(<SectionNav observer={FakeObserver} />);
		expect(current()).toEqual(["Overview"]);
	});

	it("watches each section's element on the page", () => {
		render(<SectionNav observer={FakeObserver} />);
		expect(FakeObserver.made).toHaveLength(1);
		expect(observer().observed.map((el) => el.id)).toEqual(ids);
	});

	it("moves the mark to each section reported in view, with exactly one link marked at a time", () => {
		render(<SectionNav observer={FakeObserver} />);
		observer().report(["overview", false], ["by-model", true]);
		expect(current()).toEqual(["By model"]);
		observer().report(["by-model", false], ["sessions", true]);
		expect(current()).toEqual(["Sessions"]);
		observer().report(["sessions", false], ["overview", true]);
		expect(current()).toEqual(["Overview"]);
	});

	it("marks the section nearest the top when several are in view, and the next one when it leaves", () => {
		render(<SectionNav observer={FakeObserver} />);
		observer().report(["export", true], ["projects", true], ["skills", true]);
		expect(current()).toEqual(["Projects"]);
		observer().report(["projects", false]);
		expect(current()).toEqual(["Skills"]);
	});

	it("leaves the last mark in place when no section is in view", () => {
		render(<SectionNav observer={FakeObserver} />);
		observer().report(["projects", true]);
		observer().report(["projects", false]);
		expect(current()).toEqual(["Projects"]);
	});

	it("marks with weight and an underline as well as colour, and the others plain", () => {
		render(<SectionNav observer={FakeObserver} />);
		observer().report(["daily-cost", true]);
		const [marked, plain] = [
			screen.getByRole("link", { name: "Daily cost" }),
			screen.getByRole("link", { name: "Overview" }),
		];
		expect(marked.style.textDecoration).toBe("underline");
		expect(marked.style.fontWeight).toBe("700");
		expect(marked.style.color).toBe("var(--color-accent-text)");
		expect(plain.style.textDecoration).toBe("none");
		expect(plain.style.fontWeight).toBe("500");
		expect(plain.style.color).toBe("var(--color-text-muted)");
	});

	it("leaves the links as plain anchors: a click is not intercepted and moves no mark itself", () => {
		render(<SectionNav observer={FakeObserver} />);
		const link = screen.getByRole("link", { name: "Skills" });
		const notPrevented = link.dispatchEvent(
			new MouseEvent("click", { bubbles: true, cancelable: true }),
		);
		expect(notPrevented).toBe(true);
		expect(link.getAttribute("href")).toBe("#skills");
		expect(current()).toEqual(["Overview"]);
		// What the browser's scroll to the anchor then reports is what moves it.
		observer().report(["skills", true]);
		expect(current()).toEqual(["Skills"]);
	});

	it("watches only the sections that are on the page", () => {
		document.body.replaceChildren();
		addSections(["overview", "export"]);
		render(<SectionNav observer={FakeObserver} />);
		expect(observer().observed.map((el) => el.id)).toEqual([
			"overview",
			"export",
		]);
		observer().report(["export", true]);
		expect(current()).toEqual(["Export"]);
	});

	it("stops watching when it unmounts", () => {
		const { unmount } = render(<SectionNav observer={FakeObserver} />);
		expect(observer().disconnected).toBe(false);
		unmount();
		expect(observer().disconnected).toBe(true);
	});

	it("uses the browser's IntersectionObserver when none is passed", () => {
		vi.stubGlobal("IntersectionObserver", FakeObserver);
		render(<SectionNav />);
		observer().report(["distribution", true]);
		expect(current()).toEqual(["Distribution"]);
	});

	it("marks the first link, links still working, and does not throw where there is no observer", () => {
		expect("IntersectionObserver" in globalThis).toBe(false);
		expect(() => render(<SectionNav />)).not.toThrow();
		expect(current()).toEqual(["Overview"]);
		expect(links()).toHaveLength(SECTIONS.length);
		for (const [i, link] of links().entries()) {
			expect(link.getAttribute("href")).toBe(`#${ids[i]}`);
		}
	});

	it("has no accessibility violation, with or without a section moved to", async () => {
		const view = render(<SectionNav observer={FakeObserver} />);
		await expectNoAxeViolations(view.container);
		observer().report(["efficiency", true]);
		expect(current()).toEqual(["Efficiency"]);
		await expectNoAxeViolations(view.container);
	});
});
