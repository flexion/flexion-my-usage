// Sticky bar of in-page links, one per section, in page order (ported from the forked dashboard's
// person-page section nav). The links come straight from the registry in sections.ts: every
// section is always on the page the nav sits on, so the links need no look-up in the DOM, and
// the bar is part of the first paint rather than filled in after it (which would push the page
// down once the browser had already scrolled to a #hash).
//
// The link of the section nearest the top of the screen, under the bar, is marked (myusage-gow.42):
// aria-current, plus weight and an underline so the mark is not colour alone. The links stay plain
// #hash anchors, so a click, a new tab and the hash landing work as they did; a click moves the
// mark only through the scroll it causes, which the observer reports like any other scroll.
import { useEffect, useState } from "react";
import {
	IN_VIEW_MARGIN,
	markedSection,
	type SectionObserverFactory,
} from "../lib/sectionInView";
import { SECTIONS } from "../sections";

const ORDER = SECTIONS.map(({ id }) => id);

export function SectionNav({
	observer: Observer = globalThis.IntersectionObserver,
}: {
	/**
	 * The observer to watch the sections with: the browser's unless a test passes a fake (jsdom has
	 * none). Where there is none the first link stays marked and the links still work.
	 */
	observer?: SectionObserverFactory | undefined;
}) {
	const [marked, setMarked] = useState(ORDER[0] as string);
	useEffect(() => {
		if (!Observer) return;
		const inView = new Set<string>();
		const watcher = new Observer(
			(entries) => {
				for (const { target, isIntersecting } of entries) {
					if (isIntersecting) inView.add(target.id);
					else inView.delete(target.id);
				}
				setMarked((current) => markedSection(ORDER, inView, current));
			},
			{ rootMargin: IN_VIEW_MARGIN },
		);
		for (const id of ORDER) {
			const section = document.getElementById(id);
			if (section) watcher.observe(section);
		}
		return () => watcher.disconnect();
	}, [Observer]);
	return (
		<nav
			aria-label="Sections"
			style={{
				position: "sticky",
				top: 0,
				zIndex: 10,
				display: "flex",
				gap: "0.25rem",
				overflowX: "auto",
				// Side padding so the first and last links' focus rings sit inside the scroll area, which
				// would otherwise clip them (overflow-x: auto clips on both axes).
				padding: "0.5rem 0.25rem",
				background: "var(--color-bg)",
				borderBottom: "1px solid var(--color-border)",
			}}
		>
			{SECTIONS.map(({ id, label }) => {
				const here = id === marked;
				return (
					<a
						key={id}
						href={`#${id}`}
						aria-current={here ? "location" : undefined}
						style={{
							padding: "0.25rem 0.75rem",
							borderRadius: "var(--radius-md)",
							// The accent as text is held to AA on the page background by web-theme.test.ts.
							color: here
								? "var(--color-accent-text)"
								: "var(--color-text-muted)",
							fontSize: "0.8125rem",
							fontWeight: here ? 700 : 500,
							textDecoration: here ? "underline" : "none",
							whiteSpace: "nowrap",
						}}
					>
						{label}
					</a>
				);
			})}
		</nav>
	);
}
