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
 * The strip of the viewport a section counts as in view in: from just under the sticky bar (4rem,
 * as SECTION_SCROLL_MARGIN, which the browser also leaves above a section it scrolls to) down to
 * 40% of the way. A section that a link click scrolls to lands at the top of the strip.
 */
export const IN_VIEW_MARGIN = "-64px 0px -60% 0px";

/**
 * The section to mark: of those in view, the one nearest the top (the first in page order, as
 * sections stack down the page). When none is in view, the one already marked stays.
 */
export function markedSection(
	order: readonly string[],
	inView: ReadonlySet<string>,
	current: string,
): string {
	return order.find((id) => inView.has(id)) ?? current;
}
