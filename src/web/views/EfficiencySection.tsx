// Efficiency for the window, ported from the forked dashboard's per-person Efficiency section:
// how much of the input came from the prompt cache, how big a response is on average, and how
// much of what the model wrote was reasoning, and how often a response called a tool and which
// tools (by name only, never what was sent to them). A window with no responses gets an honest empty
// state rather than a row of zeros, which would read as "measured, and nothing happened".
import {
	Bar,
	CartesianGrid,
	ComposedChart,
	Line,
	ResponsiveContainer,
	Tooltip,
	XAxis,
	YAxis,
} from "recharts";
import {
	type DayBucket,
	type DayToolCounts,
	type Efficiency,
	efficiencyOf,
	type TokenMix,
} from "../../usage-payload";
import { Card } from "../components/Card";
import { ChartTable } from "../components/ChartTable";
import { KpiCard } from "../components/KpiCard";
import { SectionHeader } from "../components/SectionHeader";
import { TONE_COLOR } from "../components/TrendBadge";
import {
	AXIS_STYLE,
	CHART_COLORS,
	GRID_STYLE,
	ON_ACCENT,
	STACK_COLORS,
	TOOLTIP_CURSOR,
} from "../lib/chartTheme";
import { dateAxis } from "../lib/dateAxis";
import {
	cacheHitReading,
	inputReading,
	type Reading,
} from "../lib/efficiencyReading";
import {
	type EfficiencyDay,
	efficiencyDays,
	efficiencySummary,
	outlierCount,
	outlierDays,
} from "../lib/efficiencySeries";
import { formatInt, formatPercent, formatTokens } from "../lib/formatters";
import { tokenTotalsOf } from "../lib/tokenTotals";
import { SECTION_IDS } from "../sections";

/** A tile's sub-line: what it measures, then (when there is one) the reading in words. */
function withReading(sub: string, reading: Reading | null) {
	if (reading === null) return sub;
	return (
		<>
			{sub}
			<span
				style={{
					display: "block",
					marginTop: "0.25rem",
					fontWeight: reading.tone === "alert" ? 700 : 500,
					color: TONE_COLOR[reading.tone],
				}}
			>
				{reading.text}
			</span>
		</>
	);
}

/** What the Reasoning share tile says about its figure, which is "-" whenever there is no share. */
function reasoningNote(efficiency: Efficiency): string {
	if (!efficiency.reasoningReported) {
		return "not reported by this window's sources";
	}
	if (efficiency.reasoningShare === null) {
		// No share with output in the window means that output came from sources with no split.
		return efficiency.avgOutputPerResponse === 0
			? "no output yet"
			: "not reported by this window's sources";
	}
	return efficiency.reasoningPartial
		? "of output plus reasoning, for sources that report it"
		: "of output plus reasoning tokens";
}

/** What the Tool-use rate tile says about its figure, which is "-" whenever there is no rate. */
function toolNote(efficiency: Efficiency): string {
	if (!efficiency.toolsReported) return "not read from this window's sources";
	return efficiency.toolsPartial
		? "of responses that called a tool, for sources that report it"
		: "of responses that called a tool";
}

/** The counts the tiles are made of: each bucket's sum and share, and their total. */
function TokenTotals({ mix }: { mix: TokenMix }) {
	const { rows, total } = tokenTotalsOf(mix);
	return (
		<section
			aria-label="Token totals"
			style={{ marginTop: "1rem", fontSize: "0.8125rem" }}
		>
			<p style={{ margin: 0, color: "var(--color-text-subtle)" }}>
				Token totals
			</p>
			<ul
				style={{
					margin: "0.375rem 0 0",
					padding: 0,
					listStyle: "none",
					fontFamily: "var(--font-mono)",
					color: "var(--color-text)",
				}}
			>
				{rows.map(({ label, tokens, share }) => (
					<li
						key={label}
						style={{ display: "flex", gap: "1rem", padding: "0.125rem 0" }}
					>
						<span style={{ minWidth: "6rem" }}>{label}</span>
						<span className="tabular-nums">
							{tokens === null ? "not reported" : formatInt(tokens)}
						</span>
						<span
							className="tabular-nums"
							style={{ color: "var(--color-text-subtle)" }}
						>
							{share === null ? "" : formatPercent(share / 100)}
						</span>
					</li>
				))}
				<li style={{ display: "flex", gap: "1rem", padding: "0.125rem 0" }}>
					<span style={{ minWidth: "6rem" }}>Total</span>
					<span className="tabular-nums">{formatInt(total)}</span>
					<span />
				</li>
			</ul>
		</section>
	);
}

/** How to read the two tiles together. */
function ReadingNote() {
	return (
		<section
			aria-label="Reading these numbers"
			style={{
				marginTop: "1rem",
				fontSize: "0.8125rem",
				color: "var(--color-text-subtle)",
			}}
		>
			<p style={{ margin: 0 }}>Reading these numbers</p>
			<p style={{ margin: "0.25rem 0 0" }}>
				Heavy input with a low cache hit rate means paying the full input price
				on every turn.
			</p>
		</section>
	);
}

/** The most-called tools by name. Only shown for a window with a source that records them. */
function TopTools({ tools }: { tools: Efficiency["topTools"] }) {
	return (
		<section
			aria-label="Top tools"
			style={{
				marginTop: "1rem",
				fontSize: "0.8125rem",
				color: "var(--color-text-subtle)",
			}}
		>
			{tools.length === 0 ? (
				<p style={{ margin: 0 }}>No tool calls in this window.</p>
			) : (
				<>
					<p style={{ margin: 0 }}>Top tools by calls</p>
					<ul
						style={{
							margin: "0.375rem 0 0",
							padding: 0,
							listStyle: "none",
							fontFamily: "var(--font-mono)",
							color: "var(--color-text)",
						}}
					>
						{tools.map(({ tool, calls }) => (
							<li
								key={tool}
								style={{ display: "flex", gap: "1rem", padding: "0.125rem 0" }}
							>
								<span>{tool}</span>
								<span className="tabular-nums">{formatInt(calls)}</span>
							</li>
						))}
					</ul>
				</>
			)}
		</section>
	);
}

const CHART_HEIGHT = 220;

/** Rendered size before the browser reports the real one - and the size under test. */
const INITIAL_DIMENSION = { width: 720, height: CHART_HEIGHT };

const CHART_MARGIN = { top: 4, right: 4, left: 0, bottom: 4 };

const TOKEN_AXIS = "tokens";
const RATE_AXIS = "rate";
const RATE_TICKS = [0, 0.25, 0.5, 0.75, 1];

/** The three series: what the legend, the tooltip and the table call them, and how each is drawn. */
type SeriesKey = "avgInput" | "cacheHitRate" | "toolUseRate";

const SERIES: Record<
	SeriesKey,
	{ name: string; color: string; dash?: string }
> = {
	avgInput: { name: "Avg input per response", color: CHART_COLORS.accent },
	cacheHitRate: {
		name: "Cache hit rate",
		color: STACK_COLORS[1] as string,
		dash: "8 4",
	},
	toolUseRate: {
		name: "Tool-use rate",
		color: STACK_COLORS[2] as string,
		dash: "2 4",
	},
};

const TITLE = "Efficiency over time";

/** One series' swatch in the legend: a square for the bars, a short dashed stroke for a line. */
function Swatch({ series }: { series: SeriesKey }) {
	const { color, dash } = SERIES[series];
	return (
		<svg width={20} height={10} aria-hidden="true" focusable="false">
			{dash === undefined ? (
				<rect width={10} height={10} x={5} rx={2} fill={color} />
			) : (
				<line
					x1={0}
					x2={20}
					y1={5}
					y2={5}
					stroke={color}
					strokeWidth={2}
					strokeDasharray={dash}
				/>
			)}
		</svg>
	);
}

function EfficiencyLegend({ shown }: { shown: SeriesKey[] }) {
	return (
		<ul
			aria-label="Legend"
			style={{
				display: "flex",
				flexWrap: "wrap",
				gap: "0.75rem",
				listStyle: "none",
				margin: 0,
				padding: "0.5rem 0 0",
				fontSize: "0.7rem",
				color: "var(--color-text-muted)",
			}}
		>
			{shown.map((series) => (
				<li
					key={series}
					style={{
						display: "inline-flex",
						alignItems: "center",
						gap: "0.3rem",
					}}
				>
					<Swatch series={series} />
					<span>{SERIES[series].name}</span>
				</li>
			))}
		</ul>
	);
}

/** A day's figures as the tooltip and the table say them: "-" where the day has none. */
function figuresOf(row: EfficiencyDay): Record<SeriesKey, string> {
	return {
		avgInput: row.avgInput === null ? "-" : formatTokens(row.avgInput),
		cacheHitRate: formatPercent(row.cacheHitRate),
		toolUseRate: formatPercent(row.toolUseRate),
	};
}

/** The hover card: the day under the cursor and its figures, in the legend's order. */
function EfficiencyTooltip({
	active,
	label,
	rows,
	shown,
}: {
	/** Set by recharts, which clones this element with the hover state. */
	active?: boolean;
	label?: string;
	rows: EfficiencyDay[];
	shown: SeriesKey[];
}) {
	// On the first render with new rows (a refresh that shifts the days) recharts still passes the
	// previous day's label, which no row has: draw nothing until its next hover state.
	const row = rows.find((candidate) => candidate.day === label);
	if (!active || row === undefined) return null;
	const figures = figuresOf(row);
	return (
		<div
			style={{
				background: "var(--color-surface-2)",
				border: "1px solid var(--color-accent-light)",
				borderRadius: 6,
				padding: "0.625rem 0.75rem",
				fontSize: "0.75rem",
				color: "var(--color-text)",
				minWidth: 220,
				boxShadow: "0 4px 24px rgba(0,0,0,0.5)",
				pointerEvents: "none",
			}}
		>
			<div
				style={{
					marginBottom: "0.4rem",
					paddingBottom: "0.4rem",
					borderBottom: "1px solid rgba(148,163,184,0.15)",
					color: "var(--color-text-muted)",
					fontFamily: "var(--font-mono)",
				}}
			>
				{label}
			</div>
			{shown.map((series) => (
				<div
					key={series}
					data-figure=""
					style={{
						display: "flex",
						alignItems: "center",
						gap: "0.5rem",
						padding: "0.15rem 0",
					}}
				>
					<span style={{ flex: 1, color: "var(--color-text-muted)" }}>
						{SERIES[series].name}
					</span>
					<span style={{ fontVariantNumeric: "tabular-nums", fontWeight: 600 }}>
						{figures[series]}
					</span>
				</div>
			))}
		</div>
	);
}

/**
 * The button above the chart that leaves the outlier days' bars out (myusage-gow.47). Its label
 * says what pressing it does, so the visible text is the accessible name; aria-pressed says whether
 * the days are hidden now.
 */
function OutlierToggle({
	count,
	pressed,
	onToggle,
}: {
	count: number;
	pressed: boolean;
	onToggle: () => void;
}) {
	return (
		<button
			type="button"
			aria-pressed={pressed}
			onClick={onToggle}
			style={{
				marginBottom: "0.5rem",
				padding: "0.25rem 0.6rem",
				fontSize: "0.7rem",
				fontWeight: 500,
				fontFamily: "var(--font-sans)",
				background: pressed ? "var(--color-accent)" : "var(--color-surface-2)",
				color: pressed ? ON_ACCENT : "var(--color-text-muted)",
				border: "none",
				borderRadius: "var(--radius-sm)",
				cursor: "pointer",
			}}
		>
			{pressed ? "Show" : "Hide"} {outlierCount(count)}
		</button>
	);
}

/**
 * Efficiency over time (myusage-gow.46): each day's average input per response as bars, its cache
 * hit rate and its tool-use rate as two lines on a 0 to 100% axis. A day with no figure has no
 * mark, and a window where no source records tool calls draws no tool line and names none. Drawn
 * only when the window has a response; the section's empty state covers the rest.
 */
function EfficiencyOverTime({
	days,
	toolDays,
	outliersHidden,
	onToggleOutliers,
}: {
	days: DayBucket[];
	toolDays: DayToolCounts[];
	/** Whether the reader has asked for the outlier days' bars to be left out. */
	outliersHidden: boolean;
	onToggleOutliers: () => void;
}) {
	const rows = efficiencyDays(days, toolDays);
	const outliers = outlierDays(rows);
	const hidden = outliersHidden ? outliers : [];
	const hiddenDays = new Set(hidden.map((row) => row.day));
	// The bars read their own field, so a hidden day keeps its figures for the tooltip and the table
	// while its bar is gone and the token axis fits the days that remain.
	const plotted = rows.map((row) => ({
		...row,
		barInput: hiddenDays.has(row.day) ? null : row.avgInput,
	}));
	const withTools = rows.some((row) => row.toolUseRate !== null);
	const shown: SeriesKey[] = withTools
		? ["avgInput", "cacheHitRate", "toolUseRate"]
		: ["avgInput", "cacheHitRate"];
	const axis = dateAxis(rows.map((row) => row.day));
	return (
		<section aria-label={TITLE} style={{ marginTop: "1.25rem" }}>
			<p
				style={{
					margin: "0 0 0.5rem",
					fontSize: "0.8125rem",
					color: "var(--color-text-subtle)",
				}}
			>
				{TITLE}
			</p>
			{outliers.length > 0 && (
				<OutlierToggle
					count={outliers.length}
					pressed={outliersHidden}
					onToggle={onToggleOutliers}
				/>
			)}
			<div
				role="img"
				aria-label={efficiencySummary(TITLE, rows, withTools, hidden.length)}
			>
				<ResponsiveContainer
					width="100%"
					height={CHART_HEIGHT}
					initialDimension={INITIAL_DIMENSION}
				>
					<ComposedChart
						accessibilityLayer={false}
						data={plotted}
						margin={CHART_MARGIN}
					>
						<CartesianGrid {...GRID_STYLE} vertical={false} />
						<XAxis
							dataKey="day"
							{...AXIS_STYLE}
							ticks={axis.ticks}
							tickFormatter={axis.format}
							interval={0}
						/>
						<YAxis
							yAxisId={TOKEN_AXIS}
							tickFormatter={formatTokens}
							{...AXIS_STYLE}
							width={56}
						/>
						<YAxis
							yAxisId={RATE_AXIS}
							orientation="right"
							domain={[0, 1]}
							ticks={RATE_TICKS}
							tickFormatter={(rate: number) => `${Math.round(rate * 100)}%`}
							{...AXIS_STYLE}
							width={44}
						/>
						<Tooltip
							cursor={TOOLTIP_CURSOR}
							content={<EfficiencyTooltip rows={rows} shown={shown} />}
						/>
						<Bar
							yAxisId={TOKEN_AXIS}
							dataKey="barInput"
							fill={SERIES.avgInput.color}
							radius={[3, 3, 0, 0]}
							isAnimationActive={false}
						/>
						<Line
							yAxisId={RATE_AXIS}
							dataKey="cacheHitRate"
							stroke={SERIES.cacheHitRate.color}
							strokeWidth={2}
							strokeDasharray={SERIES.cacheHitRate.dash}
							dot={{ r: 2 }}
							isAnimationActive={false}
						/>
						{withTools && (
							<Line
								yAxisId={RATE_AXIS}
								dataKey="toolUseRate"
								stroke={SERIES.toolUseRate.color}
								strokeWidth={2}
								strokeDasharray={SERIES.toolUseRate.dash}
								dot={{ r: 2 }}
								isAnimationActive={false}
							/>
						)}
					</ComposedChart>
				</ResponsiveContainer>
			</div>
			<EfficiencyLegend shown={shown} />
			{hidden.length > 0 && (
				<p
					style={{
						margin: "0.5rem 0 0",
						fontSize: "0.75rem",
						color: "var(--color-text-muted)",
					}}
				>
					Hidden:{" "}
					{hidden
						.map((row) => `${row.day} (${figuresOf(row).avgInput})`)
						.join(", ")}
				</p>
			)}
			<ChartTable
				title={`${TITLE} data table`}
				table={() => ({
					head: ["Day", ...shown.map((series) => SERIES[series].name)],
					rows: rows.map((row) => {
						const figures = figuresOf(row);
						const name = hiddenDays.has(row.day)
							? `${row.day} (bar hidden)`
							: row.day;
						return [name, ...shown.map((series) => figures[series])];
					}),
				})}
			/>
		</section>
	);
}

export function EfficiencySection({
	mix,
	days,
	toolDays,
	windowLabel,
	outliersHidden,
	onToggleOutliers,
}: {
	mix: TokenMix;
	/** The window's days, for the Efficiency over time chart. */
	days: DayBucket[];
	/** The window's per-day tool counts, in the order of `days`. */
	toolDays: DayToolCounts[];
	windowLabel: string;
	/**
	 * Whether the reader has asked for the outlier days' bars to be left out. Held by the page, not
	 * here, so the choice holds while it is open: this section is unmounted while a window or
	 * source loads, and the choice must outlive that, a window with no outlier, and one with no
	 * responses.
	 */
	outliersHidden: boolean;
	onToggleOutliers: () => void;
}) {
	const efficiency = efficiencyOf(mix);
	return (
		<Card label="Efficiency" id={SECTION_IDS.efficiency}>
			<SectionHeader title="Efficiency" />
			{efficiency === null ? (
				<p
					style={{
						margin: "0.75rem 0 0",
						color: "var(--color-text-subtle)",
						fontSize: "0.8125rem",
					}}
				>
					No responses in this window, so there is no efficiency to show.
				</p>
			) : (
				<>
					<div
						style={{
							display: "flex",
							gap: "1.25rem",
							flexWrap: "wrap",
							marginTop: "1rem",
						}}
					>
						<KpiCard
							label="Cache hit rate"
							value={formatPercent(efficiency.cacheHitRate)}
							sub={withReading(
								`${windowLabel} · cache reads over all input-side tokens`,
								cacheHitReading(efficiency.cacheHitRate),
							)}
						/>
						<KpiCard
							label="Avg input per response"
							value={formatTokens(efficiency.avgInputPerResponse)}
							sub={withReading(
								`${windowLabel} · fresh, cached and cache-write tokens`,
								inputReading(efficiency.avgInputPerResponse),
							)}
						/>
						<KpiCard
							label="Avg output per response"
							value={formatTokens(efficiency.avgOutputPerResponse)}
							sub={`${windowLabel} · output plus reasoning tokens`}
						/>
						<KpiCard
							label="Reasoning share"
							value={formatPercent(efficiency.reasoningShare)}
							sub={`${windowLabel} · ${reasoningNote(efficiency)}`}
						/>
						<KpiCard
							label="Tool-use rate"
							value={formatPercent(efficiency.toolUseRate)}
							sub={`${windowLabel} · ${toolNote(efficiency)}`}
						/>
					</div>
					<EfficiencyOverTime
						days={days}
						toolDays={toolDays}
						outliersHidden={outliersHidden}
						onToggleOutliers={onToggleOutliers}
					/>
					<TokenTotals mix={mix} />
					<ReadingNote />
					{efficiency.toolsReported && <TopTools tools={efficiency.topTools} />}
				</>
			)}
		</Card>
	);
}
