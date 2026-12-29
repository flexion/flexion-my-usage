// Sticky bar of in-page links, one per section, in page order (ported from the forked dashboard's
// person-page section nav). The links come straight from the registry in sections.ts: every
// section is always on the page the nav sits on, so the links need no look-up in the DOM, and
// the bar is part of the first paint rather than filled in after it (which would push the page
// down once the browser had already scrolled to a #hash).
//
// The link of the section nearest the top of the screen, under the bar, is marked (myusage-gow.42):
// aria-current, plus weight and an underline so the mark is not colour alone. The links stay plain
// #hash anchors, so a click, a new tab and the hash landing work as they did. A click marks its
// section at once, and so does the #hash the page opened on: the last sections can't be scrolled up
// into the observer's strip, so the scroll alone would never mark them. That choice holds, whatever
// the observer reports while the scroll settles, until the reader scrolls or presses a key
// themselves; from then on the mark follows the observer again. The #hash is held once per page
// load, by the first nav to mount; a modified or non-primary click (opening elsewhere) marks nothing.
import { useEffect, useRef, useState } from "react";
import {
	createLandingLatch,
	IN_VIEW_MARGIN,
	isPlainActivation,
	type LandingLatch,
	markedSection,
	type SectionObserverFactory,
} from "../lib/sectionInView";
import { SECTIONS } from "../sections";

/** Shared by every nav this page load mounts, so the landing #hash is held by the first only. */
const PAGE_LOAD = createLandingLatch();

const ORDER = SECTIONS.map(({ id }) => id);

/** The reader's own input, which ends a chosen section's hold on the mark. */
const READER_INPUT = ["wheel", "touchstart", "keydown", "pointerdown"] as const;

export function SectionNav({
	observer: Observer = globalThis.IntersectionObserver,
	landing = PAGE_LOAD,
}: {
	/**
	 * The observer to watch the sections with: the browser's unless a test passes a fake (jsdom has
	 * none). Where there is none the first link stays marked and the links still work.
	 */
	observer?: SectionObserverFactory | undefined;
	/**
	 * Who holds the #hash the page opened on: the page load's own latch unless a test passes one,
	 * so a nav that remounts (the dashboard does, on a window or source change) does not hold the
	 * same #hash a second time.
	 */
	landing?: LandingLatch | undefined;
}) {
	const [landedOn] = useState(() => landing.take(ORDER, window.location.hash));
	const [marked, setMarked] = useState(landedOn ?? (ORDER[0] as string));
	const chosen = useRef(landedOn);
	const inView = useRef(new Set<string>());
	useEffect(() => {
		const release = () => {
			chosen.current = null;
		};
		for (const type of READER_INPUT) {
			window.addEventListener(type, release, { passive: true });
		}
		return () => {
			for (const type of READER_INPUT)
				window.removeEventListener(type, release);
		};
	}, []);
	useEffect(() => {
		if (!Observer) return;
		inView.current.clear();
		const watcher = new Observer(
			(entries) => {
				for (const { target, isIntersecting } of entries) {
					if (isIntersecting) inView.current.add(target.id);
					else inView.current.delete(target.id);
				}
				setMarked((current) =>
					markedSection(ORDER, inView.current, current, chosen.current),
				);
			},
			{ rootMargin: IN_VIEW_MARGIN },
		);
		for (const id of ORDER)
			watcher.observe(document.getElementById(id) as Element);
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
						onClick={(event) => {
							// A new-tab or download click leaves this page where it is.
							if (!isPlainActivation(event)) return;
							chosen.current = id;
							setMarked(id);
						}}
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
