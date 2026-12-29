// Top-of-page KPI row, ported from the forked dashboard's per-person KPIs: one headline cost
// tile plus responses and tokens. Every figure is notional, so there's no billed/subscription
// pair of tiles. Each tile carries its change against the previous window of the same length
// (myusage-gow.3): a rise in cost is flagged as the thing to notice; a rise in responses or
// tokens is just a number. When a monthly plan price was given (`--plan`, myusage-gow.23) a
// fourth tile shows the cost as a multiple of that price prorated to the window; without one
// there is no tile. With Month to date selected, a plain line after the tiles says where the
// month lands at the current pace (myusage-gow.31).
import type { PeriodTotals } from "../../usage-payload";
import { KpiCard } from "../components/KpiCard";
import { TrendBadge } from "../components/TrendBadge";
import { formatCurrency, formatInt, formatTokens } from "../lib/formatters";
import { formatMultiple, planValue } from "../lib/planValue";
import type { MonthProjection } from "../lib/projection";
import { previousLabel, trendOf } from "../lib/trend";

/**
 * Under a cent of cost change is rounding, not a trend. (The figure itself prints fractions of a
 * cent when the whole total is under one, but a one-cent move is the smallest worth a badge.)
 */
const COST_MIN_DELTA = 0.01;

export function UsageKpis({
	totals,
	previous,
	previousDays,
	planMonthlyPrice,
	windowLabel,
	projection,
}: {
	totals: PeriodTotals;
	/** The window of the same length just before this one. */
	previous: PeriodTotals;
	/** How many days that window (and this one) cover, for the badges' "vs previous N days". */
	previousDays: number;
	/** What the subscriptions cost per month, or null when none was entered (no Plan Value tile). */
	planMonthlyPrice: number | null;
	windowLabel: string;
	/** Where the month lands at this pace, or null when there is nothing to project. */
	projection: MonthProjection | null;
}) {
	const comparedTo = previousLabel(previousDays);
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
				<p
					style={{
						margin: "0.75rem 0 0",
						fontSize: "0.8125rem",
						color: "var(--color-text-muted)",
					}}
				>
					{projectionLine(projection)}
				</p>
			)}
		</>
	);
}

/** "$412.10 so far (18 of 31 days, today included) - on pace for $709.73 this month, 13 days left". */
function projectionLine(p: MonthProjection): string {
	const left = `${p.daysLeft} ${p.daysLeft === 1 ? "day" : "days"} left`;
	return `${formatCurrency(p.costSoFar)} so far (${p.elapsedDays} of ${p.daysInMonth} days, today included) - on pace for ${formatCurrency(p.projected)} this month, ${left}`;
}
