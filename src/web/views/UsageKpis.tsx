// Top-of-page KPI row, ported from the forked dashboard's per-person KPIs: one headline cost
// tile plus responses and tokens. Every figure is notional, so there's no billed/subscription
// pair of tiles. Each tile carries its change against the previous window of the same length
// (myusage-gow.3): a rise in cost is flagged as the thing to notice; a rise in responses or
// tokens is just a number. When a monthly plan price was given (`--plan`, myusage-gow.23) a
// fourth tile shows the cost as a multiple of that price prorated to the window; without one
// there is no tile. With Month to date selected, a plain line after the tiles says where the
// month lands at the current pace (myusage-gow.31); when the files behind the month's early days
// are gone, a sentence says so in its place. A note under the tiles says when the window reaches
// back past the oldest session file still on disk (myusage-gow.72).
import type { PeriodTotals } from "../../usage-payload";
import { KpiCard } from "../components/KpiCard";
import { TrendBadge } from "../components/TrendBadge";
import { formatCurrency, formatInt, formatTokens } from "../lib/formatters";
import { formatMultiple, planValue } from "../lib/planValue";
import type { MonthProjection } from "../lib/projection";
import { COST_MIN_DELTA, previousLabel, trendOf } from "../lib/trend";

export function UsageKpis({
	totals,
	previous,
	previousDays,
	sameTimeOfDay,
	planMonthlyPrice,
	windowLabel,
	projection,
	projectionIncomplete,
	coverageNote,
}: {
	totals: PeriodTotals;
	/** The window of the same length just before this one. */
	previous: PeriodTotals;
	/** How many days that window (and this one) cover, for the badges' "vs previous N days". */
	previousDays: number;
	/** True for Today: the previous period is yesterday up to the same clock time, not all of it. */
	sameTimeOfDay?: boolean;
	/** What the subscriptions cost per month, or null when none was entered (no Plan Value tile). */
	planMonthlyPrice: number | null;
	windowLabel: string;
	/** Where the month lands at this pace, or null when there is nothing to project. */
	projection: MonthProjection | null;
	/** True when the month's first day is before the oldest day a source on show goes back to. */
	projectionIncomplete: boolean;
	/** What to say about how far back the session files reach, or null when nothing. */
	coverageNote: string | null;
}) {
	const comparedTo = previousLabel(previousDays, sameTimeOfDay);
	const plan = planValue(totals.notionalCost, planMonthlyPrice, previousDays);
	return (
		<>
			<div style={{ display: "flex", gap: "1.25rem", flexWrap: "wrap" }}>
				<KpiCard
					accent
					label="Notional Cost"
					value={formatCurrency(totals.notionalCost)}
					delta={
						<TrendBadge
							trend={trendOf(totals.notionalCost, previous.notionalCost, {
								risingIsBad: true,
								minDelta: COST_MIN_DELTA,
							})}
							comparedTo={comparedTo}
						/>
					}
					sub={`${windowLabel} · tokens x published rates`}
				/>
				{plan && (
					<KpiCard
						label="Plan Value"
						value={formatMultiple(plan.multiple)}
						sub={`${windowLabel} · against ${formatCurrency(plan.proratedPrice)} of plan, prorated`}
					/>
				)}
				<KpiCard
					label="Responses"
					value={formatInt(totals.responses)}
					delta={
						<TrendBadge
							trend={trendOf(totals.responses, previous.responses)}
							comparedTo={comparedTo}
						/>
					}
					sub={windowLabel}
				/>
				<KpiCard
					label="Total Tokens"
					value={formatTokens(totals.tokens)}
					delta={
						<TrendBadge
							trend={trendOf(totals.tokens, previous.tokens)}
							comparedTo={comparedTo}
						/>
					}
					sub={windowLabel}
				/>
			</div>
			{projection && (
				<p style={PLAIN_LINE}>
					{projectionIncomplete ? INCOMPLETE_MONTH : projectionLine(projection)}
				</p>
			)}
			{coverageNote && (
				<p role="note" style={PLAIN_LINE}>
					{coverageNote}
				</p>
			)}
		</>
	);
}

/** A line of plain text under the tiles: not a tile, not a live region. */
const PLAIN_LINE = {
	margin: "0.75rem 0 0",
	fontSize: "0.8125rem",
	color: "var(--color-text-muted)",
} as const;

/** What stands where the projection would, when the files behind the month's early days are gone. */
const INCOMPLETE_MONTH =
	"The month's early days are incomplete, so there is no projection for this month.";

/** "$412.10 so far (18 of 31 days, today included) - on pace for $709.73 this month, 13 days left". */
function projectionLine(p: MonthProjection): string {
	const left = `${p.daysLeft} ${p.daysLeft === 1 ? "day" : "days"} left`;
	return `${formatCurrency(p.costSoFar)} so far (${p.elapsedDays} of ${p.daysInMonth} days, today included) - on pace for ${formatCurrency(p.projected)} this month, ${left}`;
}
