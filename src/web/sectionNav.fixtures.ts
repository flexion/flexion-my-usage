import { act, cleanup } from "@testing-library/react";
import { afterEach, beforeEach, vi } from "vitest";
import type {
	SectionObserver,
	SectionObserverEntry,
} from "./lib/sectionInView.js";
import { SECTIONS } from "./sections.js";

// jsdom has no IntersectionObserver (and no layout to feed one), so the nav takes its observer
// through a seam. This stand-in records what it was asked to watch and lets a test report which
// sections are in view, the way the browser would on scrolling.
export class FakeObserver implements SectionObserver {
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

export const ids = SECTIONS.map(({ id }) => id);

/**
 * Sets up each test in the file with the page a nav sits on: one element per section in the body
 * and no observer made yet, and takes it all down again after.
 */
export function setUpSectionPage() {
	beforeEach(() => {
		FakeObserver.made = [];
		for (const id of ids) {
			const el = document.createElement("section");
			el.id = id;
			document.body.append(el);
		}
	});
	afterEach(() => {
		cleanup();
		window.location.hash = "";
		vi.unstubAllGlobals();
		document.body.replaceChildren();
	});
}
