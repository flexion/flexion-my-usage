// The right-edge drawer the day and session details share: a labeled dialog with a heading and a
// Close button, closing on Escape, with focus going in on open and back to whatever opened it on
// close. Only one is open at a time: opening one closes the other. There's no backdrop and no focus
// trap: while it's open it reserves its own width as padding on the page (see DRAWER_WIDTH), so
// nothing sits under it and the controls that open it (the chart, the window picker, the
// Jump-to-day input, a table's rows) all stay usable.
import {
	type ReactNode,
	type RefObject,
	useEffect,
	useLayoutEffect,
	useRef,
} from "react";
import { useNarrow } from "../lib/useNarrow";

/**
 * The drawer's width on a wide screen, and the page padding reserved while it is open. Capped at
 * 60vw so a window only a little wider than the cutoff still keeps a strip of page.
 */
const DRAWER_WIDTH = "min(26rem, 60vw)";

/**
 * On a narrow screen (see isNarrow) the drawer is the screen's width and reserves no padding: a
 * page strip beside it would be too thin to use, and the Close button and Escape are how it goes.
 */
const NARROW_DRAWER_WIDTH = "100vw";

/**
 * The one open drawer, if any: only one is ever open at a time, so a drawer that opens closes the
 * one before it (a day opened over a session, or the other way round) and takes over the page
 * padding the first one reserved.
 */
let current: { close: () => void } | null = null;
let paddingBeforeDrawer = "";

export function Drawer({
	ariaLabel,
	heading,
	actions,
	onClose,
	fallbackFocus,
	keepFocusOnFallback = false,
	children,
}: {
	ariaLabel: string;
	/** The h3's content. */
	heading: ReactNode;
	/** Buttons that sit before Close, in the same wrapping row. */
	actions?: ReactNode;
	onClose: () => void;
	/**
	 * Where focus lands on close when nothing focusable opened the drawer. Clicking an SVG bar
	 * leaves focus on the body or, in a browser, on the chart's root svg (Recharts gives it
	 * tabindex 0); neither is somewhere to return to, so only an HTMLElement counts as an opener.
	 */
	fallbackFocus?: RefObject<HTMLElement | null>;
	/**
	 * Leave focus where it is when the fallback itself opened the drawer, rather than moving it
	 * to Close: for a field the user is typing in (the Jump-to-day input). Without it, a click
	 * that happened to focus the fallback (a table that is focusable by script only) still
	 * moves focus into the drawer.
	 */
	keepFocusOnFallback?: boolean;
	children: ReactNode;
}) {
	const closeButton = useRef<HTMLButtonElement>(null);
	// What the drawer was last given to call on close, so the shared entry below never goes stale
	// and a new onClose needs no re-registration.
	const onCloseRef = useRef(onClose);
	useLayoutEffect(() => {
		onCloseRef.current = onClose;
	}, [onClose]);

	// Register as the one open drawer. The first to open saves the page's own padding; a drawer
	// that opens over another closes it and inherits the reservation, so the padding is put back
	// only by the drawer that is still the current one when it closes. A layout effect, so a drawer
	// is current before it first paints and the one it replaces is gone with it.
	useLayoutEffect(() => {
		const entry = { close: () => onCloseRef.current() };
		const previous = current;
		if (previous === null)
			paddingBeforeDrawer = document.body.style.paddingRight;
		current = entry;
		previous?.close();
		return () => {
			if (current !== entry) return;
			current = null;
			document.body.style.paddingRight = paddingBeforeDrawer;
		};
	}, []);

	// Reserve the drawer's width beside the page while it is open, so the fixed panel covers
	// nothing (at 1440px it would otherwise sit over the window picker and the latest bars). On a
	// narrow screen the drawer covers the page and reserves nothing, and follows the screen if it
	// is resized while open.
	const narrow = useNarrow();
	useLayoutEffect(() => {
		document.body.style.paddingRight = narrow
			? paddingBeforeDrawer
			: DRAWER_WIDTH;
	}, [narrow]);

	// Focus goes in on open and back out on close. The opener is read before focus moves, and only
	// on the first run: a later run (StrictMode's second pass, or the fallback changing) would find
	// focus already on Close and take that for the opener.
	const openerRef = useRef<HTMLElement | null | undefined>(undefined);
	useEffect(() => {
		if (openerRef.current === undefined) {
			const active = document.activeElement;
			openerRef.current =
				active instanceof HTMLElement && active !== document.body
					? active
					: null;
		}
		const opener = openerRef.current;
		// When the opener is the fallback (the Jump-to-day input) focus stays put: moving it to
		// Close would break typing a date and arrow-stepping after the first valid day.
		if (
			opener === null ||
			!keepFocusOnFallback ||
			opener !== fallbackFocus?.current
		)
			closeButton.current?.focus();
		return () => {
			// Closing from another control (the Tokens toggle, say) must not steal its focus: only
			// restore when focus has nowhere else to be, as when the focused Close button is removed.
			const focused = document.activeElement;
			if (focused !== null && focused !== document.body) return;
			const target = opener?.isConnected ? opener : fallbackFocus?.current;
			target?.focus();
		};
	}, [fallbackFocus, keepFocusOnFallback]);

	useEffect(() => {
		const onKeyDown = (event: KeyboardEvent) => {
			if (event.key === "Escape") onClose();
		};
		document.addEventListener("keydown", onKeyDown);
		return () => document.removeEventListener("keydown", onKeyDown);
	}, [onClose]);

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
				width: narrow ? NARROW_DRAWER_WIDTH : DRAWER_WIDTH,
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
				<div
					style={{
						display: "flex",
						flexWrap: "wrap",
						alignItems: "baseline",
						gap: "0.35rem",
					}}
				>
					{actions}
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
			</div>
			{children}
		</div>
	);
}
