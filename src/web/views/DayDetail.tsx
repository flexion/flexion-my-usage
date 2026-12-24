// One day's per-model breakdown, opened by clicking a bar (or picking the day in the date
// input), as a drawer fixed to the right edge (components/Drawer.tsx). Stands in for the forked
// dashboard's per-day events drawer: that one listed individual requests from a server-side
// query, while this page only has the day's per-model totals (and, being one local user's data,
// no user column). Another bar swaps the day and the open one's bar toggles it shut.
// Opening it closes an open session drawer (one drawer at a time).
import type { RefObject } from "react";
import type { DayBucket } from "../../usage-payload";
import { Drawer } from "../components/Drawer";
import { ModelList } from "../components/ModelList";
import { formatCurrency, formatInt, formatTokens } from "../lib/formatters";
import { rankModels } from "../lib/modelStacks";

export function DayDetail({
	day,
	labelFor,
	onClose,
	fallbackFocus,
	keepFocusOnFallback,
}: {
	day: DayBucket;
	labelFor: (key: string) => string;
	onClose: () => void;
	/** Where focus lands on close when nothing focusable opened the drawer (see Drawer). */
	fallbackFocus?: RefObject<HTMLElement | null>;
	/** Leave focus on the fallback when it opened the drawer (see Drawer). */
	keepFocusOnFallback?: boolean;
}) {
	const models = rankModels([day]);
	return (
		<Drawer
			ariaLabel={`Usage on ${day.day}`}
			heading={
				<>
					<span style={{ fontFamily: "var(--font-mono)" }}>{day.day}</span>
					{" - "}
					{formatCurrency(day.notionalCost)}, {formatTokens(day.tokens)} tokens,{" "}
					{formatInt(day.responses)} responses
				</>
			}
			onClose={onClose}
			fallbackFocus={fallbackFocus}
			keepFocusOnFallback={keepFocusOnFallback}
		>
			{models.length === 0 ? (
				<p style={{ margin: 0, color: "var(--color-text-subtle)" }}>
					No usage on this day.
				</p>
			) : (
				<ModelList models={models} labelFor={labelFor} />
			)}
		</Drawer>
	);
}
