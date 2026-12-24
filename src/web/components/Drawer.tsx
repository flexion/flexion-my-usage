// The right-edge drawer the day and session details share: a labeled dialog with a heading and a
// Close button, closing on Escape, with focus going in on open and back to whatever opened it on
// close. There's no backdrop and no focus trap: while it's open it reserves its own width as
// padding on the page (see DRAWER_WIDTH), so nothing sits under it and the controls that open it
// (the chart, the window picker, the Jump-to-day input, a table's rows) all stay usable.
import { type ReactNode, type RefObject, useEffect, useRef } from "react";

/**
 * The drawer's width, and the page padding reserved while it is open. Capped at 60vw so on a
 * narrow screen the page keeps a usable strip instead of collapsing to nothing.
 */
const DRAWER_WIDTH = "min(26rem, 60vw)";

/**
 * The drawers open right now, oldest first. A day drawer and a session drawer can be open at once
 * (each is opened from its own section), so what is shared between them lives here: the page
 * padding is reserved by the first to open and released by the last to close, whichever order
 * they close in, and Escape closes only the newest.
 */
const openDrawers: object[] = [];
let paddingBeforeDrawers = "";

export function Drawer({
	ariaLabel,
	heading,
	onClose,
	fallbackFocus,
	children,
}: {
	ariaLabel: string;
	/** The h3's content. */
	heading: ReactNode;
	onClose: () => void;
	/**
	 * Where focus lands on close when nothing focusable opened the drawer. Clicking an SVG bar
	 * leaves focus on the body or, in a browser, on the chart's root svg (Recharts gives it
	 * tabindex 0); neither is somewhere to return to, so only an HTMLElement counts as an opener.
	 */
	fallbackFocus?: RefObject<HTMLElement | null>;
	children: ReactNode;
}) {
	const closeButton = useRef<HTMLButtonElement>(null);
	const self = useRef({}).current;

	// Reserve the drawer's width beside the page while it is open, so the fixed panel covers
	// nothing (at 1440px it would otherwise sit over the window picker and the latest bars).
	// Only the first drawer to open saves the page's own padding and only the last to close puts
	// it back, so closing out of order can't leave the reservation behind.
	useEffect(() => {
		if (openDrawers.length === 0)
			paddingBeforeDrawers = document.body.style.paddingRight;
		openDrawers.push(self);
		document.body.style.paddingRight = DRAWER_WIDTH;
		return () => {
			openDrawers.splice(openDrawers.indexOf(self), 1);
			if (openDrawers.length === 0)
				document.body.style.paddingRight = paddingBeforeDrawers;
		};
	}, [self]);

	// Focus goes in on open and back out on close. The opener is read before focus moves, and a
	// later swap of what the drawer shows keeps it mounted, so it stays the original opener.
	useEffect(() => {
		const active = document.activeElement;
		const opener =
			active instanceof HTMLElement && active !== document.body ? active : null;
		// When the opener is the fallback (the Jump-to-day input) focus stays put: moving it to
		// Close would break typing a date and arrow-stepping after the first valid day.
		if (opener === null || opener !== fallbackFocus?.current)
			closeButton.current?.focus();
		return () => {
			// Closing from another control (the Tokens toggle, say) must not steal its focus: only
			// restore when focus has nowhere else to be, as when the focused Close button is removed.
			const current = document.activeElement;
			if (current !== null && current !== document.body) return;
			const target = opener?.isConnected ? opener : fallbackFocus?.current;
			target?.focus();
		};
	}, [fallbackFocus]);

	useEffect(() => {
		const onKeyDown = (event: KeyboardEvent) => {
			if (event.key === "Escape" && openDrawers.at(-1) === self) onClose();
		};
		document.addEventListener("keydown", onKeyDown);
		return () => document.removeEventListener("keydown", onKeyDown);
	}, [onClose, self]);

	return (
		<div
			role="dialog"
			aria-label={ariaLabel}
			style={{
				position: "fixed",
				top: 0,
				right: 0,
				bottom: 0,
				zIndex: 20,
				width: DRAWER_WIDTH,
				overflowY: "auto",
				boxSizing: "border-box",
				padding: "1rem",
				background: "var(--color-surface)",
				borderLeft: "1px solid var(--color-border-strong)",
				boxShadow: "-8px 0 24px rgba(0,0,0,0.4)",
				fontSize: "0.8125rem",
			}}
		>
			<div
				style={{
					display: "flex",
					justifyContent: "space-between",
					alignItems: "baseline",
					gap: "1rem",
					marginBottom: "0.5rem",
				}}
			>
				<h3 style={{ margin: 0, fontSize: "0.8125rem", fontWeight: 600 }}>
					{heading}
				</h3>
				<button
					type="button"
					ref={closeButton}
					onClick={onClose}
					style={{
						background: "transparent",
						border: "1px solid var(--color-border)",
						borderRadius: "var(--radius-sm)",
						color: "var(--color-text-muted)",
						fontSize: "0.72rem",
						padding: "0.2rem 0.5rem",
						cursor: "pointer",
					}}
				>
					Close
				</button>
			</div>
			{children}
		</div>
	);
}
