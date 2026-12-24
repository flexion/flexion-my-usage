// The custom date range's two fields and Apply (myusage-gow.27). A range that can't be used is
// explained beside the fields it is about and loads nothing; what was typed stays, to be fixed
// in place.
import { type CSSProperties, useId, useState } from "react";
import { checkRange, type DateRange } from "../../usage-window";
import { ON_ACCENT } from "../lib/chartTheme";

const FIELD: CSSProperties = {
	padding: "0.25rem 0.4rem",
	fontSize: "0.72rem",
	fontFamily: "var(--font-mono)",
	background: "var(--color-surface-2)",
	color: "var(--color-text)",
	border: "1px solid var(--color-border-strong)",
	borderRadius: "var(--radius-sm)",
	lineHeight: 1,
	colorScheme: "dark",
};

const LABEL: CSSProperties = {
	display: "flex",
	alignItems: "center",
	gap: "0.35rem",
	fontSize: "0.72rem",
	color: "var(--color-text-subtle)",
};

export function RangeForm({
	initial,
	problem,
	now,
	onApply,
}: {
	/** The fields' starting text: the range in the URL (even a bad one), or empty. */
	initial: DateRange;
	/** Why the range in the URL can't be shown, or null. */
	problem: string | null;
	now: () => Date;
	/** Called with a range that checked out. */
	onApply: (range: DateRange) => void;
}) {
	const [from, setFrom] = useState(initial.from);
	const [to, setTo] = useState(initial.to);
	// What the last Apply refused, which then replaces the URL's own problem.
	const [refused, setRefused] = useState<string | null>(null);
	const explanationId = useId();
	const message = refused ?? problem;
	const describedBy = message === null ? undefined : explanationId;
	return (
		<form
			onSubmit={(event) => {
				event.preventDefault();
				const checked = checkRange(from, to, now());
				setRefused(checked.ok ? null : checked.message);
				if (checked.ok) onApply(checked.range);
			}}
			style={{
				display: "flex",
				alignItems: "center",
				flexWrap: "wrap",
				gap: "0.75rem",
			}}
		>
			<label style={LABEL}>
				Start date
				<input
					type="date"
					value={from}
					onChange={(event) => setFrom(event.target.value)}
					aria-invalid={message !== null}
					aria-describedby={describedBy}
					style={FIELD}
				/>
			</label>
			<label style={LABEL}>
				End date
				<input
					type="date"
					value={to}
					onChange={(event) => setTo(event.target.value)}
					aria-invalid={message !== null}
					aria-describedby={describedBy}
					style={FIELD}
				/>
			</label>
			<button
				type="submit"
				style={{
					padding: "0.3rem 0.8rem",
					fontSize: "0.7rem",
					fontWeight: 500,
					fontFamily: "var(--font-sans)",
					background: "var(--color-accent)",
					color: ON_ACCENT,
					border: "none",
					borderRadius: "var(--radius-sm)",
					cursor: "pointer",
					textTransform: "uppercase",
					letterSpacing: "0.05em",
				}}
			>
				Apply
			</button>
			{message !== null && (
				<p
					id={explanationId}
					role="alert"
					style={{
						margin: 0,
						padding: "0.375rem 0.625rem",
						background: "var(--color-error-bg)",
						border: "1px solid var(--color-error)",
						borderRadius: "var(--radius-lg)",
						fontSize: "0.8125rem",
					}}
				>
					{message}
				</p>
			)}
		</form>
	);
}
