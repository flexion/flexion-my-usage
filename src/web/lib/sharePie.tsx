// The pie view of a stacked chart, ported from the forked dashboard's share pie: a pie of each
// slice's share of the window, and a list beside it that names every slice with its value and
// percent so the figures read without hovering. Slice colors come from the same rank rule as the
// stacked bars (stackColorFor), so a model keeps its color when the toggle flips.
//
// Two changes from the forked dashboard's version: the pie doesn't animate in (the stacked bars
// don't either - see DailyCostSection), and it has no hover tooltip, because the list already
// carries every figure a tooltip would.
import { Cell, Pie, PieChart } from "recharts";
import { OTHER_KEY } from "./modelStacks";
import type { PercentShare } from "./percentShare";
import { stackColorFor } from "./stackedSeries";

const PIE_SIZE = 220;

export function SharePie({
	shares,
	displayKey,
	formatValue,
	label,
	colorKeys,
}: {
	/** From toPercentShares: largest first, Other last. Never empty here. */
	shares: PercentShare[];
	displayKey: (key: string) => string;
	formatValue: (value: number) => string;
	/** The share list's accessible name, e.g. "Share of cost by model". */
	label: string;
	/**
	 * The keys whose order sets the colors, when the bars color by something other than each
	 * slice's rank (the By source stack keeps a source's color from window to window).
	 */
	colorKeys?: string[];
}) {
	const namedKeys =
		colorKeys ?? shares.filter((s) => s.key !== OTHER_KEY).map((s) => s.key);
	const colorOf = (key: string) => stackColorFor(key, namedKeys);

	return (
		<div
			style={{
				display: "flex",
				alignItems: "center",
				gap: "1.5rem",
				flexWrap: "wrap",
				padding: "0.5rem 0",
			}}
		>
			{/* The drawing repeats the list beside it, so assistive tech skips it. */}
			<div aria-hidden="true">
				<PieChart accessibilityLayer={false} width={PIE_SIZE} height={PIE_SIZE}>
					<Pie
						data={shares}
						dataKey="value"
						nameKey="key"
						innerRadius={55}
						outerRadius={100}
						stroke="var(--color-surface)"
						isAnimationActive={false}
						// Recharts makes the pie group a tab stop by default; the wrapper is aria-hidden, and
						// the share list beside it is the keyboard-and-reader route.
						rootTabIndex={-1}
					>
						{shares.map((s) => (
							<Cell key={s.key} fill={colorOf(s.key)} />
						))}
					</Pie>
				</PieChart>
			</div>
			<ul
				aria-label={label}
				style={{
					flex: 1,
					minWidth: 240,
					listStyle: "none",
					margin: 0,
					padding: 0,
					fontSize: "0.75rem",
					color: "var(--color-text-muted)",
				}}
			>
				{shares.map((s) => (
					<li
						key={s.key}
						style={{
							display: "flex",
							alignItems: "center",
							gap: "0.5rem",
							padding: "0.2rem 0",
						}}
					>
						<span
							data-swatch={colorOf(s.key)}
							style={{
								display: "inline-block",
								width: 10,
								height: 10,
								borderRadius: 2,
								background: colorOf(s.key),
								flexShrink: 0,
							}}
						/>
						<span
							style={{
								flex: 1,
								minWidth: 0,
								overflow: "hidden",
								textOverflow: "ellipsis",
								whiteSpace: "nowrap",
								fontFamily:
									s.key === OTHER_KEY ? "var(--font-sans)" : "var(--font-mono)",
							}}
						>
							{displayKey(s.key)}
						</span>
						<span style={{ fontVariantNumeric: "tabular-nums" }}>
							{formatValue(s.value)}
						</span>
						<span
							style={{
								width: "3.5rem",
								textAlign: "right",
								fontVariantNumeric: "tabular-nums",
								fontWeight: 600,
								color: "var(--color-text)",
							}}
						>
							{s.percent.toFixed(1)}%
						</span>
					</li>
				))}
			</ul>
		</div>
	);
}
