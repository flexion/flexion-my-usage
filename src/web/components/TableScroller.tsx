// The wrapper a wide table sits in, so it scrolls sideways within its card instead of pushing the
// page past it. On a narrow screen it is a tab stop, so the columns past the card's edge can be
// scrolled to from the keyboard, as the day drawer's list is; on a wide one the table fits and
// the wrapper adds no tab stop.
import type { ReactNode } from "react";
import { useNarrow } from "../lib/useNarrow";

export function TableScroller({
	name,
	children,
}: {
	/** What the table is, as its own accessible name: "Costliest sessions". */
	name: string;
	/** The table, which takes `name` as its aria-label. */
	children: ReactNode;
}) {
	const narrow = useNarrow();
	return (
		<section
			tabIndex={narrow ? 0 : undefined}
			aria-label={`${name}, scrollable`}
			style={{ overflowX: "auto", marginTop: "0.75rem" }}
		>
			{children}
		</section>
	);
}
