// One day's per-model breakdown, opened by clicking a bar (or picking the day in the date
// input), as a drawer fixed to the right edge. Stands in for the forked dashboard's per-day
// events drawer: that one listed individual requests from a server-side query, while this page
// only has the day's per-model totals (and, being one local user's data, no user column).
//
// Like that drawer it closes on Escape, and focus goes into it on open and back to whatever
// opened it on close. There's no backdrop and no focus trap: while it's open it reserves its own
// width as padding on the page (see DRAWER_WIDTH), so nothing sits under it and the chart, the
// window picker and the Jump-to-day input all stay usable. Another bar swaps the day and the open
// one's bar toggles it shut.
import { type RefObject, useEffect, useRef } from "react";
import type { DayBucket } from "../../usage-payload";
import { formatCurrency, formatInt, formatTokens } from "../lib/formatters";
import { rankModels } from "../lib/modelStacks";

/**
 * The drawer's width, and the page padding reserved while it is open. Capped at 60vw so on a
 * narrow screen the page keeps a usable strip instead of collapsing to nothing.
 */
const DRAWER_WIDTH = "min(26rem, 60vw)";

export function DayDetail({
	day,
	labelFor,
	onClose,
	fallbackFocus,
}: {
	day: DayBucket;
	labelFor: (key: string) => string;
	onClose: () => void;
	/**
	 * Where focus lands on close when nothing focusable opened the drawer. Clicking an SVG bar
	 * leaves focus on the body or, in a browser, on the chart's root svg (Recharts gives it
	 * tabindex 0); neither is somewhere to return to, so only an HTMLElement counts as an opener.
	 */
	fallbackFocus?: RefObject<HTMLElement | null>;
}) {
	const models = rankModels([day]);
	const closeButton = useRef<HTMLButtonElement>(null);

	// Reserve the drawer's width beside the page while it is open, so the fixed panel covers
	// nothing (at 1440px it would otherwise sit over the window picker and the latest bars).
	useEffect(() => {
		const before = document.body.style.paddingRight;
		document.body.style.paddingRight = DRAWER_WIDTH;
		return () => {
			document.body.style.paddingRight = before;
		};
	}, []);

	// Focus goes in on open and back out on close. The opener is read before focus moves, and a
	// later day swap keeps the drawer mounted, so it stays the original opener.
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
			if (event.key === "Escape") onClose();
		};
		document.addEventListener("keydown", onKeyDown);
		return () => document.removeEventListener("keydown", onKeyDown);
	}, [onClose]);

	return (
		<div
			role="dialog"
			aria-label={`Usage on ${day.day}`}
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
					<span style={{ fontFamily: "var(--font-mono)" }}>{day.day}</span>
					{" - "}
					{formatCurrency(day.notionalCost)}, {formatTokens(day.tokens)} tokens,{" "}
					{formatInt(day.responses)} responses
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
			{models.length === 0 ? (
				<p style={{ margin: 0, color: "var(--color-text-subtle)" }}>
					No usage on this day.
				</p>
			) : (
				<ul
					aria-label="Models"
					style={{ listStyle: "none", margin: 0, padding: 0 }}
				>
					{models.map((row) => (
						<li
							key={row.key}
							style={{
								display: "flex",
								alignItems: "center",
								gap: "0.75rem",
								padding: "0.15rem 0",
							}}
						>
							<span
								style={{
									flex: 1,
									minWidth: 0,
									overflow: "hidden",
									textOverflow: "ellipsis",
									whiteSpace: "nowrap",
									fontFamily: "var(--font-mono)",
									color: "var(--color-text-muted)",
								}}
							>
								{labelFor(row.key)}
							</span>
							<span className="tabular-nums">
								{formatTokens(row.tokens)} tokens
								{row.unpricedTokens > 0 &&
									` (${formatTokens(row.unpricedTokens)} unpriced)`}
							</span>
							<span
								className="tabular-nums"
								style={{
									fontWeight: 600,
									minWidth: "5rem",
									textAlign: "right",
								}}
							>
								{formatCurrency(row.notionalCost)}
							</span>
						</li>
					))}
				</ul>
			)}
		</div>
	);
}
