// Sticky bar of in-page links, one per section that is actually on the page (ported from the
// forked dashboard's person-page section nav). The registry says which sections can exist and in
// what order; the page says which do right now - a section that isn't rendered gets no link, so
// the bar never points at nothing. Presence is read from the DOM after each render, which is the
// one place that knows what the sections' own components decided to show.
import { useLayoutEffect, useState } from "react";
import { SECTIONS, type Section } from "../sections";

export function SectionNav({
	sections = SECTIONS,
}: {
	sections?: readonly Section[];
}) {
	const [present, setPresent] = useState<readonly Section[]>([]);
	// No dependency list: any render of the page can add or remove a section. A fresh array is
	// never identical to the last one, so keep the old state unless the content changed, or every
	// render would schedule another.
	useLayoutEffect(() => {
		const next = sections.filter(({ id }) => document.getElementById(id));
		setPresent((current) =>
			current.length === next.length &&
			current.every((section, i) => section.id === next[i]?.id)
				? current
				: next,
		);
	});
	if (present.length === 0) return null;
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
				padding: "0.5rem 0",
				background: "var(--color-bg)",
				borderBottom: "1px solid var(--color-border)",
			}}
		>
			{present.map(({ id, label }) => (
				<a
					key={id}
					href={`#${id}`}
					style={{
						padding: "0.25rem 0.75rem",
						borderRadius: "var(--radius-md)",
						color: "var(--color-text-muted)",
						fontSize: "0.8125rem",
						fontWeight: 500,
						textDecoration: "none",
						whiteSpace: "nowrap",
					}}
				>
					{label}
				</a>
			))}
		</nav>
	);
}
