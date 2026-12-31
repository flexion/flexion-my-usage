// The change-against-the-previous-period badge on a KPI tile (myusage-gow.3). The decisions - what
// counts as up, down or flat, which way is bad - are made in lib/trend.ts; this only draws them.
// The arrow and words carry the direction, so colour is never the only signal.
import {
	describeTrend,
	type Trend,
	type TrendTone,
	versusPhrase,
} from "../lib/trend";

export const TONE_COLOR: Record<TrendTone, string> = {
	alert: "var(--color-warning)",
	good: "var(--color-success)",
	neutral: "var(--color-text-muted)",
};

export function TrendBadge({
	trend,
	comparedTo,
	compact = false,
}: {
	trend: Trend;
	/** What the figure is compared against, e.g. "previous 30 days". */
	comparedTo: string;
	/**
	 * For a table cell under a "vs previous" heading: the arrow and figure alone, in line. The
	 * spoken label still names what it is compared against.
	 */
	compact?: boolean;
}) {
	const described = describeTrend(trend);
	if (!described) return null;
	return (
		<span
			role="img"
			aria-label={`${described.words} ${versusPhrase(comparedTo)}`}
			style={{
				display: compact ? "inline" : "block",
				marginTop: compact ? undefined : "0.375rem",
				fontSize: "0.75rem",
				fontWeight: trend.tone === "alert" ? 700 : 500,
				color: TONE_COLOR[trend.tone],
			}}
		>
			{compact ? described.text : `${described.text} vs ${comparedTo}`}
		</span>
	);
}
