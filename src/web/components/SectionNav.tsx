// Sticky bar of in-page links, one per section, in page order (ported from the forked dashboard's
// person-page section nav). The links come straight from the registry in sections.ts: every
// section is always on the page the nav sits on, so there is nothing to look up in the DOM, and
// the bar is part of the first paint rather than filled in after it (which would push the page
// down once the browser had already scrolled to a #hash).
import { SECTIONS } from "../sections";

export function SectionNav() {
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
			{SECTIONS.map(({ id, label }) => (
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
