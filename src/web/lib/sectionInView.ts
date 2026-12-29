// Which section the sticky nav marks. The browser's IntersectionObserver reports which sections
// cross a strip just under the bar; this picks the one to mark from them. The observer arrives
// through the small interfaces below, so the nav is driven by a hand-turned fake in tests (jsdom
// has none) and by the browser's own in the page, and the choice stays plain code.

/** What the nav needs to know about one change the browser reports. */
export interface SectionObserverEntry {
	target: Element;
	isIntersecting: boolean;
}

/** The part of IntersectionObserver the nav uses. */
export interface SectionObserver {
	observe(element: Element): void;
	disconnect(): void;
}

/** A constructor shaped like IntersectionObserver's, which satisfies it. */
export type SectionObserverFactory = new (
	callback: (entries: SectionObserverEntry[]) => void,
	options?: { rootMargin?: string },
) => SectionObserver;

/**
 * The strip of the viewport a section counts as in view in: from 64px down (a root margin takes px
 * or %, not rem) to 40% of the way. The browser lands a section it scrolls to at
 * SECTION_SCROLL_MARGIN, 4rem, which is 56px at the page's 14px root font size, so the section's top
 * sits 8px above the strip and its body runs into it. A section near the end of the page can
 * never be scrolled up into the strip (the page runs out first), so a click or a #hash landing
 * marks it directly: see markedSection's `chosen`.
 */
export const IN_VIEW_MARGIN = "-64px 0px -60% 0px";

/**
 * The section to mark. A section the reader chose (a click on its link, or the #hash the page
 * opened on) wins while `chosen` holds it, because the scroll to it may stop short of the strip
 * (the last sections) or pass through others on the way. Otherwise, of those in view, the one
 * nearest the top (the first in page order, as sections stack down the page); when none is in
 * view, the one already marked stays.
 */
export function markedSection(
	order: readonly string[],
	inView: ReadonlySet<string>,
	current: string,
	chosen: string | null = null,
): string {
	return chosen ?? order.find((id) => inView.has(id)) ?? current;
}

/** The section a location's #hash names, or null when it names none (or nothing). */
export function sectionFromHash(
	order: readonly string[],
	hash: string,
): string | null {
	const id = hash.slice(1);
	return order.find((section) => section === id) ?? null;
}

/**
 * Holds the #hash the page opened on once per page load. The nav remounts whenever the dashboard
 * does (a window or source change swaps in the loading skeleton), and the URL keeps its #hash
 * through that, so a nav that read the hash on every mount would hold the landing section again
 * after the reader had scrolled away from it and changed the window. The first mount takes the
 * hash; every later one gets none.
 */
export interface LandingLatch {
	take(order: readonly string[], hash: string): string | null;
}

/** A fresh latch: one per page load in the page (see SectionNav), one per test elsewhere. */
export function createLandingLatch(): LandingLatch {
	let taken = false;
	return {
		take(order, hash) {
			if (taken) return null;
			taken = true;
			return sectionFromHash(order, hash);
		},
	};
}

/** What of a click matters to whether the browser scrolls this tab to the link's section. */
export interface ClickFacts {
	button: number;
	ctrlKey: boolean;
	metaKey: boolean;
	shiftKey: boolean;
	altKey: boolean;
	defaultPrevented: boolean;
}

/**
 * Whether a click on a section link is a plain activation, which the browser follows in the
 * current tab. A modified or non-primary click opens the section elsewhere (a new tab or window,
 * a download), and a click something else already handled goes nowhere here, so neither should
 * move or hold the mark.
 */
export function isPlainActivation({
	button,
	ctrlKey,
	metaKey,
	shiftKey,
	altKey,
	defaultPrevented,
}: ClickFacts): boolean {
	return (
		button === 0 &&
		!ctrlKey &&
		!metaKey &&
		!shiftKey &&
		!altKey &&
		!defaultPrevented
	);
}
