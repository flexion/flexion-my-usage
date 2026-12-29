// @vitest-environment jsdom
import { render, screen, within } from "@testing-library/react";
import { expect, it } from "vitest";
import { FakeObserver, setUpSectionPage } from "../sectionNav.fixtures.js";
import { SectionNav } from "./SectionNav";

// Its own file, and a single test, because the page load's latch is module state shared by every
// nav that mounts: the real default, with no latch passed in, is what is under test here, and
// vitest gives each file a fresh module registry.
setUpSectionPage();

const current = () =>
	within(screen.getByRole("navigation", { name: "Sections" }))
		.getAllByRole("link")
		.filter((link) => link.hasAttribute("aria-current"))
		.map((link) => link.textContent);

it("holds the #hash the page opened on at the first mount only, so a remount for a new window follows the observer", () => {
	window.location.hash = "#export";
	const first = render(<SectionNav observer={FakeObserver} />);
	expect(current()).toEqual(["Export"]);
	// The reader scrolls back up by hand, then picks another window: the dashboard swaps in its
	// loading skeleton and the nav unmounts, with the #hash still in the URL.
	first.unmount();
	render(<SectionNav observer={FakeObserver} />);
	expect(window.location.hash).toBe("#export");
	expect(current()).toEqual(["Overview"]);
	(FakeObserver.made[1] as FakeObserver).report(["overview", true]);
	expect(current()).toEqual(["Overview"]);
	(FakeObserver.made[1] as FakeObserver).report(
		["overview", false],
		["projects", true],
	);
	expect(current()).toEqual(["Projects"]);
});
