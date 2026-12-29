// @vitest-environment jsdom
import { fireEvent, render, screen, within } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import { expectNoAxeViolations } from "../a11y.fixtures.js";
import { createLandingLatch } from "../lib/sectionInView";
import { FakeObserver, ids, setUpSectionPage } from "../sectionNav.fixtures.js";
import { SECTIONS } from "../sections";
import { SectionNav } from "./SectionNav";

setUpSectionPage();

const bar = () => screen.getByRole("navigation", { name: "Sections" });
const links = () => within(bar()).getAllByRole("link");
const current = () =>
	links()
		.filter((link) => link.hasAttribute("aria-current"))
		.map((link) => link.textContent);
const observer = () => FakeObserver.made[0] as FakeObserver;

describe("SectionNav", () => {
	it("links to every registry section, in registry order, each to its anchor", () => {
		render(
			<SectionNav observer={FakeObserver} landing={createLandingLatch()} />,
		);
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
		render(
			<SectionNav observer={FakeObserver} landing={createLandingLatch()} />,
		);
		expect(bar().style.position).toBe("sticky");
		expect(bar().style.top).toBe("0px");
	});

	it("leaves room around the links so a focus ring at either end isn't cut off by the scroll area", () => {
		render(
			<SectionNav observer={FakeObserver} landing={createLandingLatch()} />,
		);
		expect(bar().style.paddingLeft).not.toBe("0px");
		expect(bar().style.paddingRight).not.toBe("0px");
	});
});

describe("SectionNav: the section in view", () => {
	it("marks the first link before anything has been reported", () => {
		render(
			<SectionNav observer={FakeObserver} landing={createLandingLatch()} />,
		);
		expect(current()).toEqual(["Overview"]);
	});

	it("watches each section's element on the page", () => {
		render(
			<SectionNav observer={FakeObserver} landing={createLandingLatch()} />,
		);
		expect(FakeObserver.made).toHaveLength(1);
		expect(observer().observed.map((el) => el.id)).toEqual(ids);
	});

	it("moves the mark to each section reported in view, with exactly one link marked at a time", () => {
		render(
			<SectionNav observer={FakeObserver} landing={createLandingLatch()} />,
		);
		observer().report(["overview", false], ["by-model", true]);
		expect(current()).toEqual(["By model"]);
		observer().report(["by-model", false], ["sessions", true]);
		expect(current()).toEqual(["Sessions"]);
		observer().report(["sessions", false], ["overview", true]);
		expect(current()).toEqual(["Overview"]);
	});

	it("marks the section nearest the top when several are in view, and the next one when it leaves", () => {
		render(
			<SectionNav observer={FakeObserver} landing={createLandingLatch()} />,
		);
		observer().report(["export", true], ["projects", true], ["skills", true]);
		expect(current()).toEqual(["Projects"]);
		observer().report(["projects", false]);
		expect(current()).toEqual(["Skills"]);
	});

	it("leaves the last mark in place when no section is in view", () => {
		render(
			<SectionNav observer={FakeObserver} landing={createLandingLatch()} />,
		);
		observer().report(["projects", true]);
		observer().report(["projects", false]);
		expect(current()).toEqual(["Projects"]);
	});

	it("marks with weight and an underline as well as colour, and the others plain", () => {
		render(
			<SectionNav observer={FakeObserver} landing={createLandingLatch()} />,
		);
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

	it("leaves the links as plain anchors: a click is not intercepted and keeps its href", () => {
		render(
			<SectionNav observer={FakeObserver} landing={createLandingLatch()} />,
		);
		const link = screen.getByRole("link", { name: "Skills" });
		const notPrevented = fireEvent.click(link);
		expect(notPrevented).toBe(true);
		expect(link.getAttribute("href")).toBe("#skills");
	});

	it("marks the section whose link is clicked at once, though the observer reports an earlier one", () => {
		render(
			<SectionNav observer={FakeObserver} landing={createLandingLatch()} />,
		);
		observer().report(["skills", true]);
		fireEvent.click(screen.getByRole("link", { name: "Export" }));
		expect(current()).toEqual(["Export"]);
		// The scroll to the end of the page settles with Export short of the strip.
		observer().report(["skills", false], ["latency", true]);
		expect(current()).toEqual(["Export"]);
		observer().report(["latency", false], ["skills", true]);
		expect(current()).toEqual(["Export"]);
	});

	it("marks the clicked link even when the scroll reports nothing at all", () => {
		render(
			<SectionNav observer={FakeObserver} landing={createLandingLatch()} />,
		);
		fireEvent.click(screen.getByRole("link", { name: "Response latency" }));
		expect(current()).toEqual(["Response latency"]);
	});

	it.each(["wheel", "touchstart", "keydown", "pointerdown"])(
		"follows the observer again once the reader's own %s follows a click",
		(type) => {
			render(
				<SectionNav observer={FakeObserver} landing={createLandingLatch()} />,
			);
			fireEvent.click(screen.getByRole("link", { name: "Export" }));
			observer().report(["skills", true]);
			expect(current()).toEqual(["Export"]);
			fireEvent(window, new Event(type, { bubbles: true }));
			// Marked still, until the browser reports a change; then it follows the strip.
			expect(current()).toEqual(["Export"]);
			observer().report(["projects", true]);
			expect(current()).toEqual(["Projects"]);
		},
	);

	it("marks another clicked link in turn, and the reader's input between two clicks does not undo the second", () => {
		render(
			<SectionNav observer={FakeObserver} landing={createLandingLatch()} />,
		);
		fireEvent.click(screen.getByRole("link", { name: "Export" }));
		fireEvent(window, new Event("wheel"));
		fireEvent.click(screen.getByRole("link", { name: "By model" }));
		observer().report(["overview", true]);
		expect(current()).toEqual(["By model"]);
	});

	it("marks the section the page opened on by its #hash, and holds it against the observer until the reader scrolls", () => {
		window.location.hash = "#export";
		render(
			<SectionNav observer={FakeObserver} landing={createLandingLatch()} />,
		);
		expect(current()).toEqual(["Export"]);
		observer().report(["skills", true]);
		expect(current()).toEqual(["Export"]);
		fireEvent.wheel(window);
		observer().report(["projects", true]);
		expect(current()).toEqual(["Projects"]);
	});

	it("marks the hash's section even where there is no observer", () => {
		window.location.hash = "#latency";
		render(<SectionNav landing={createLandingLatch()} />);
		expect(current()).toEqual(["Response latency"]);
	});

	it("marks the first link for a #hash that is not a section", () => {
		window.location.hash = "#somewhere-else";
		render(
			<SectionNav observer={FakeObserver} landing={createLandingLatch()} />,
		);
		expect(current()).toEqual(["Overview"]);
		observer().report(["sessions", true]);
		expect(current()).toEqual(["Sessions"]);
	});

	it("does not move or hold the mark for a click the browser opens elsewhere, and still never intercepts it", () => {
		render(
			<SectionNav observer={FakeObserver} landing={createLandingLatch()} />,
		);
		observer().report(["overview", true]);
		const skills = screen.getByRole("link", { name: "Skills" });
		for (const modifier of [
			{ ctrlKey: true },
			{ metaKey: true },
			{ shiftKey: true },
			{ altKey: true },
			{ button: 1 },
			{ button: 2 },
		]) {
			expect(fireEvent.click(skills, modifier)).toBe(true);
			expect(current()).toEqual(["Overview"]);
		}
		// Nothing was held, so the observer's next report moves the mark.
		observer().report(["overview", true]);
		expect(current()).toEqual(["Overview"]);
		observer().report(["overview", false], ["projects", true]);
		expect(current()).toEqual(["Projects"]);
	});

	it("leaves Overview marked after a Ctrl+click on Skills while Overview is in view", () => {
		render(
			<SectionNav observer={FakeObserver} landing={createLandingLatch()} />,
		);
		observer().report(["overview", true]);
		fireEvent.click(screen.getByRole("link", { name: "Skills" }), {
			ctrlKey: true,
		});
		observer().report(["overview", true]);
		expect(current()).toEqual(["Overview"]);
	});

	it("leaves the mark alone for a click something else already handled", () => {
		render(
			<SectionNav observer={FakeObserver} landing={createLandingLatch()} />,
		);
		const skills = screen.getByRole("link", { name: "Skills" });
		skills.addEventListener("click", (event) => event.preventDefault());
		fireEvent.click(skills);
		expect(current()).toEqual(["Overview"]);
	});

	it("keeps the hold through the browser's own scroll, which is not the reader's input", () => {
		render(
			<SectionNav observer={FakeObserver} landing={createLandingLatch()} />,
		);
		fireEvent.click(screen.getByRole("link", { name: "Export" }));
		fireEvent.scroll(window);
		fireEvent.scroll(document.body);
		observer().report(["skills", true]);
		expect(current()).toEqual(["Export"]);
	});

	it("keeps a link's clicked section marked through the Enter that activated it (keydown, click, keyup)", () => {
		render(
			<SectionNav observer={FakeObserver} landing={createLandingLatch()} />,
		);
		const export_ = screen.getByRole("link", { name: "Export" });
		fireEvent.keyDown(export_, { key: "Enter" });
		fireEvent.click(export_);
		fireEvent.keyUp(export_, { key: "Enter" });
		observer().report(["skills", true]);
		expect(current()).toEqual(["Export"]);
		// The next keydown is the reader's, and ends the hold.
		fireEvent.keyDown(export_, { key: "ArrowDown" });
		observer().report(["projects", true]);
		expect(current()).toEqual(["Projects"]);
	});

	it("releases the hold on the reader's input after a second click too", () => {
		render(
			<SectionNav observer={FakeObserver} landing={createLandingLatch()} />,
		);
		fireEvent.click(screen.getByRole("link", { name: "Export" }));
		fireEvent.wheel(window);
		fireEvent.click(screen.getByRole("link", { name: "By model" }));
		observer().report(["overview", true]);
		expect(current()).toEqual(["By model"]);
		fireEvent.wheel(window);
		observer().report(["overview", false], ["distribution", true]);
		expect(current()).toEqual(["Distribution"]);
	});

	it("holds the landing #hash once: a nav that remounts with the hash still in the URL follows the observer", () => {
		window.location.hash = "#export";
		const landing = createLandingLatch();
		const first = render(
			<SectionNav observer={FakeObserver} landing={landing} />,
		);
		expect(current()).toEqual(["Export"]);
		first.unmount();
		render(<SectionNav observer={FakeObserver} landing={landing} />);
		expect(current()).toEqual(["Overview"]);
		FakeObserver.made[1]?.report(["distribution", true]);
		expect(current()).toEqual(["Distribution"]);
	});

	it("stops watching when it unmounts", () => {
		const { unmount } = render(
			<SectionNav observer={FakeObserver} landing={createLandingLatch()} />,
		);
		expect(observer().disconnected).toBe(false);
		unmount();
		expect(observer().disconnected).toBe(true);
	});

	it("uses the browser's IntersectionObserver when none is passed", () => {
		vi.stubGlobal("IntersectionObserver", FakeObserver);
		render(<SectionNav landing={createLandingLatch()} />);
		observer().report(["distribution", true]);
		expect(current()).toEqual(["Distribution"]);
	});

	it("marks the first link, links still working, and does not throw where there is no observer", () => {
		expect("IntersectionObserver" in globalThis).toBe(false);
		expect(() =>
			render(<SectionNav landing={createLandingLatch()} />),
		).not.toThrow();
		expect(current()).toEqual(["Overview"]);
		expect(links()).toHaveLength(SECTIONS.length);
		for (const [i, link] of links().entries()) {
			expect(link.getAttribute("href")).toBe(`#${ids[i]}`);
		}
	});

	it("has no accessibility violation, with or without a section moved to", async () => {
		const view = render(
			<SectionNav observer={FakeObserver} landing={createLandingLatch()} />,
		);
		await expectNoAxeViolations(view.container);
		observer().report(["efficiency", true]);
		expect(current()).toEqual(["Efficiency"]);
		await expectNoAxeViolations(view.container);
	});
});
