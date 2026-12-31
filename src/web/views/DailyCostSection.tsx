// The daily chart card, ported from the forked dashboard's per-person Daily Cost section: the
// Total | By model | By source and Cost | Tokens toggles, the stacked-by-model bars with their hover
// tooltip and legend, the rounded single-series bars, the Bars | Pie toggle (By model only: a
// pie of each model's share of the window, with a list of values and percents beside it - By
// source has one too, of each source's share), and
// the click-a-day drill-down (plus the keyboard-operable date input that mirrors it).
//
// Two more things from the dashboard: the calendar-aware date axis (lib/dateAxis.ts: month
// boundaries named, other days thinned so 30 and 90 bars stay readable), and the per-bucket
// token stack (lib/tokenBucketSeries.ts): Total in Tokens mode stacks each day's input, output,
// cache read, cache write and reasoning instead of drawing one bar for their sum.
//
// And two daily averages as reference lines across the bars or areas (not the pie): this window's
// per completed day (today left out), solid, and the previous window's, dashed, so a day above
// the earlier pace stands out. They carry no text of their own: a label inside the plot printed
// over the x-axis day numbers when the average was small next to the bars. A legend row under the
// chart names them and their figures.
//
// Left behind, because this page has nothing for it to show: the billed-vs-subscription split and
// its hatched bars (every figure here is one notional measure).
//
// One deliberate change: bars don't animate in. Recharts' grow-from-zero animation made the
// drawn chart depend on frame timing, which is also what made it untestable deterministically
// in jsdom, and a page read once over loopback gains nothing from the motion. The pie doesn't
// animate in either.
import {
	type ReactElement,
	type RefObject,
	useCallback,
	useEffect,
	useMemo,
	useRef,
	useState,
} from "react";
import {
	Area,
	AreaChart,
	Bar,
	BarChart,
	CartesianGrid,
	Cell,
	ReferenceLine,
	ResponsiveContainer,
	Tooltip,
	XAxis,
	YAxis,
} from "recharts";
import type { DayResponses } from "../../usage-day";
import type { DayBucket, PeriodTotals } from "../../usage-payload";
import { sourceLabel } from "../../usage-source";
import { Card, CardHeader } from "../components/Card";
import { ChartTable } from "../components/ChartTable";
import {
	MEASURE_OPTIONS,
	MeasureToggle,
	type ToggleOption,
} from "../components/MeasureToggle";
import { SectionHeader } from "../components/SectionHeader";
import { type Metric, metricFormatters } from "../lib/chartMeasure";
import {
	dailySummary,
	dayPoints,
	previousAverageLabel,
	seriesTable,
	thisPeriodAverageLabel,
	yesterdayByThisTimeLabel,
} from "../lib/chartSummary";
import {
	AREA_CURSOR,
	AXIS_STYLE,
	CHART_COLORS,
	GRID_STYLE,
	MONEY_AXIS_WIDTH,
	REFERENCE_COLOR,
	THIS_PERIOD_COLOR,
	TOOLTIP_CURSOR,
} from "../lib/chartTheme";
import { periodAverage } from "../lib/dailyAverage";
import {
	type ChartShape,
	dayFromSearch,
	daySearch,
	metricFromSearch,
	metricSearch,
	type StackBy,
	shapeFromSearch,
	shapeSearch,
	stackFromSearch,
	stackSearch,
} from "../lib/dailyCostParams";
import { dateAxis } from "../lib/dateAxis";
import {
	buildModelStacks,
	OTHER_KEY,
	type SeriesRow,
	seriesRows,
	totalRows,
} from "../lib/modelStacks";
import { sumByKey, toPercentShares } from "../lib/percentShare";
import { SharePie } from "../lib/sharePie";
import { activeSources, sourceRows } from "../lib/sourceStacks";
import {
	StackedSeriesLegend,
	StackedTooltip,
	stackColorFor,
} from "../lib/stackedSeries";
import {
	activeTokenBuckets,
	tokenBucketLabel,
	tokenBucketRows,
} from "../lib/tokenBucketSeries";
import { useUrlParam } from "../lib/useUrlParam";
import { SECTION_IDS } from "../sections";
import { DayDetail } from "./DayDetail";

const STACK_OPTIONS: ToggleOption<StackBy>[] = [
	{ value: "none", label: "Total" },
	{ value: "model", label: "By model" },
	{ value: "source", label: "By source" },
];

const SHAPE_OPTIONS: ToggleOption<ChartShape>[] = [
	{ value: "bars", label: "Bars" },
	{ value: "pie", label: "Pie" },
];

/**
 * The Total chart's one series. Doubles as its tooltip label: labelFor passes a key it has never
 * seen through unchanged, so the tooltip reads "Total" with no second label function to wire.
 */
const TOTAL_KEY = "Total";

const CHART_HEIGHT = 240;

/**
 * The most days a stacked chart draws as bars (myusage-gow.29). Past it the stacks are drawn as
 * areas: at a year a bar is under two pixels wide, no target to click, and each of a year's
 * day-by-model segments is its own run of React components - a heavy year spent several seconds
 * drawing them. An area is one path per stack however many days it spans.
 */
export const MAX_BAR_DAYS = 120;

/** The dash of the previous window's average line, which tells it from the solid one without colour. */
const PREVIOUS_DASH = "4 3";

/** One entry of the legend under the chart: a swatch of the line, and what it says. */
function AverageEntry({
	color,
	dash,
	label,
}: {
	color: string;
	dash?: string;
	label: string;
}) {
	return (
		<li
			style={{
				display: "inline-flex",
				alignItems: "center",
				gap: "0.4rem",
			}}
		>
			<svg aria-hidden="true" width={20} height={10} style={{ flexShrink: 0 }}>
				<line
					x1={0}
					y1={5}
					x2={20}
					y2={5}
					stroke={color}
					strokeWidth={2}
					strokeDasharray={dash}
				/>
			</svg>
			<span>{label}</span>
		</li>
	);
}

/** Rendered size before the browser reports the real one - and the size under test. */
const INITIAL_DIMENSION = { width: 720, height: CHART_HEIGHT };

const CHART_MARGIN = { top: 4, right: 4, left: 0, bottom: 4 };

/** Recharts' shape props for one bar - only the fields RoundedBar draws from. */
interface BarShapeProps {
	x?: number;
	y?: number;
	width?: number;
	height?: number;
	fill?: string;
}

/** A bar with rounded top corners and a square base; nothing at all for an empty day. */
export function RoundedBar({
	x = 0,
	y = 0,
	width = 0,
	height = 0,
	fill,
}: BarShapeProps) {
	if (height <= 0) return null;
	const r = Math.min(3, height);
	return (
		<path
			d={`M${x},${y + height} L${x},${y + r} Q${x},${y} ${x + r},${y} L${x + width - r},${y} Q${x + width},${y} ${x + width},${y + r} L${x + width},${y + height} Z`}
			fill={fill}
		/>
	);
}

/**
 * Keyboard-operable counterpart to clicking a bar: the bars are SVG shapes with no tab stop, so
 * this native date input, bounded to the window, is how a day's detail opens without a mouse.
 */
function DayJumpInput({
	selectedDay,
	onDaySelect,
	first,
	last,
	inputRef,
}: {
	inputRef: RefObject<HTMLInputElement | null>;
	selectedDay: string | null;
	onDaySelect: (day: string | null) => void;
	first: string;
	last: string;
}) {
	// What the input shows while it holds a value the window does not: a browser can report a
	// date year-digit by year-digit (0002-.., 0020-.., 0202-.., 2026-..), and an intermediate one
	// is no day to open. It stays here, out of the address, so the typing is not undone and adds no
	// history entry; only a day inside the window (or a cleared input) is passed on.
	const [draft, setDraft] = useState<string | null>(null);
	// A day chosen elsewhere (a bar, Back, a window change) takes over the input from the draft.
	const [draftFor, setDraftFor] = useState(selectedDay);
	if (draftFor !== selectedDay) {
		setDraftFor(selectedDay);
		setDraft(null);
	}
	return (
		<label
			style={{
				display: "flex",
				alignItems: "center",
				gap: "0.35rem",
				fontSize: "0.72rem",
				color: "var(--color-text-subtle)",
			}}
		>
			Jump to day
			<input
				ref={inputRef}
				type="date"
				value={draft ?? selectedDay ?? ""}
				min={first}
				max={last}
				onChange={(e) => {
					const typed = e.target.value;
					if (typed !== "" && (typed < first || typed > last)) setDraft(typed);
					else {
						setDraft(null);
						onDaySelect(typed || null);
					}
				}}
				style={{
					padding: "0.25rem 0.4rem",
					fontSize: "0.72rem",
					fontFamily: "var(--font-mono)",
					background: "var(--color-surface-2)",
					color: "var(--color-text)",
					border: "1px solid var(--color-border)",
					borderRadius: "var(--radius-sm)",
					lineHeight: 1,
					colorScheme: "dark",
				}}
			/>
		</label>
	);
}

function DrillDownHint({
	selectedDay,
	areas,
}: {
	selectedDay: string | null;
	/** The stacks are drawn as areas (see MAX_BAR_DAYS): a day is clicked in the chart, not as a bar. */
	areas: boolean;
}) {
	return (
		<p
			style={{
				margin: "0 0 0.5rem",
				fontSize: "0.75rem",
				color: "var(--color-text-subtle)",
			}}
		>
			{areas
				? "Click a day in the chart, or pick a day with Jump to day, to see that day's models."
				: "Click a bar, or pick a day with Jump to day, to see that day's models."}
			{selectedDay && (
				<>
					{" "}
					Showing{" "}
					<strong style={{ color: "var(--color-text)" }}>{selectedDay}</strong>{" "}
					- click it again or press Escape to close.
				</>
			)}
		</p>
	);
}

export function DailyCostSection({
	days,
	previous,
	sameTimeOfDay,
	today,
	labelFor,
	windowLabel,
	sources,
	loadDay,
}: {
	/** The window, oldest first - never empty (aggregateDaily always returns the full window). */
	days: DayBucket[];
	/**
	 * The totals of the window of the same length just before it, for the previous-average line.
	 * From the same source filter as `days`.
	 */
	previous: PeriodTotals;
	/**
	 * True for Today: the previous total is yesterday up to the same clock time, so its line is
	 * named for that and not as a per-day average.
	 */
	sameTimeOfDay: boolean;
	/**
	 * The local calendar day today (YYYY-MM-DD). A window that ends on it leaves it out of its
	 * average, as the day is not over; a window that ended before it counts every day.
	 */
	today: string;
	labelFor: (key: string) => string;
	/** The window's name as the caption says it ("Last 7 days", "Month to date"). */
	windowLabel: string;
	/**
	 * Every source with usage anywhere, in the page's order, not just those in this window: a
	 * source's color is its place in this list, so it keeps it from one window to the next.
	 */
	sources: string[];
	/**
	 * One day's individual responses, for the source the days were made for (the open day's
	 * drawer lists them). The same function from one render to the next, or the list asks again.
	 */
	loadDay: (day: string) => Promise<DayResponses>;
}) {
	// The card's choices live in the page URL, so a reload or a shared link lands on the same view.
	// A toggle redraws the same place and replaces the current history entry; opening a day adds
	// one, so Back closes the drawer.
	const [stackBy, chooseStack] = useUrlParam(stackFromSearch, stackSearch);
	const [shape, chooseShape] = useUrlParam(shapeFromSearch, shapeSearch);
	const [metric, chooseMetric] = useUrlParam(metricFromSearch, metricSearch);
	const [selectedDay, setSelectedDay] = useUrlParam(dayFromSearch, daySearch);
	const setStackBy = (next: StackBy) => chooseStack(next, "replace");
	const setShape = (next: ChartShape) => chooseShape(next, "replace");
	const setMetric = (next: Metric) => chooseMetric(next, "replace");
	const [hoveredKey, setHoveredKey] = useState<string | null>(null);
	const dayInput = useRef<HTMLInputElement>(null);

	const fmt = metricFormatters(metric);
	const first = (days[0] as DayBucket).day;
	const last = (days[days.length - 1] as DayBucket).day;
	const detailIndex = days.findIndex((day) => day.day === selectedDay);
	const detail = days[detailIndex];

	const closeDetail = useCallback(() => setSelectedDay(null), [setSelectedDay]);

	// A day the window on show does not hold (an edited link, or a window picked since) opens
	// nothing: it is taken out of the address, in place, so Back does not land on it.
	useEffect(() => {
		if (selectedDay !== null && detail === undefined)
			setSelectedDay(null, "replace");
	}, [selectedDay, detail, setSelectedDay]);

	// A click on a day toggles that day's detail: clicking the open day again closes it.
	const toggleDay = (day: string) =>
		setSelectedDay(selectedDay === day ? null : day);
	const onBarClick = (item: { payload?: unknown }) =>
		toggleDay((item.payload as SeriesRow).date);
	// An area chart has no bar to click, so the click is on the chart: the day under the cursor.
	const onAreaChartClick = (state: { activeLabel?: string | number }) => {
		if (state.activeLabel !== undefined) toggleDay(String(state.activeLabel));
	};

	// Rebuilt only when the days or the measure change, not on a hover or a picked day.
	const stacks = useMemo(
		() => buildModelStacks(seriesRows(days, metric)),
		[days, metric],
	);
	const hasAny = stacks.totals.length > 0;
	// By source stacks the same days by the source that produced them, with no Other fold.
	// One description of the stack, so the bars, their tooltip, the legend and the pie all name and
	// color a source the same way.
	const sourceStackRows = useMemo(
		() => sourceRows(days, metric),
		[days, metric],
	);
	const sourceStack = {
		rows: sourceStackRows,
		keys: activeSources(sourceStackRows),
		colorKeys: sources,
		displayKey: sourceLabel,
	};
	const bySource = stackBy === "source";
	// Pie mode only exists under a stack (By model, By source); Total always draws bars.
	const showPie = stackBy !== "none" && shape === "pie";
	// By source, only the sources the bars and legend draw: one whose responses are all unpriced
	// sums to zero in Cost mode and is left out everywhere, like a model with no cost.
	const shares = toPercentShares(
		bySource
			? new Map(
					[...sumByKey(sourceStack.rows)].filter(([key]) =>
						sourceStack.keys.includes(key),
					),
				)
			: sumByKey(stacks.rows),
	);
	const axis = useMemo(() => dateAxis(days.map((d) => d.day)), [days]);
	// Total in Tokens mode splits each day into its token buckets; Total in Cost mode has no split.
	const bucketRows = useMemo(() => tokenBucketRows(days), [days]);
	const bucketKeys = activeTokenBuckets(bucketRows);
	const byBucket = stackBy === "none" && metric === "tokens";
	const areas = (stackBy !== "none" || byBucket) && days.length > MAX_BAR_DAYS;
	const legendKeys = stacks.hasOther
		? [...stacks.keys, OTHER_KEY]
		: stacks.keys;
	// Other renders first so it stacks at the bottom of each bar.
	const renderKeys = stacks.hasOther
		? [OTHER_KEY, ...stacks.keys]
		: stacks.keys;

	// The chart's text alternative: a sentence for its accessible name and the same figures as a
	// table, in the stack the chart is drawn in. The drawing itself is an image to assistive tech
	// and not a keyboard stop (accessibilityLayer={false} on each chart): its click-a-bar drill-down
	// has the Jump to day input as its keyboard route.
	const title = fmt.title("Daily");
	const stackName = bySource
		? "source"
		: stackBy === "model"
			? "model"
			: byBucket
				? "token type"
				: null;
	// This window's average per completed day, and the previous window's average per day, each drawn
	// as a line (not on the pie) and named in the legend under the chart. The first is null while no
	// day has completed (only today); the second when the previous window had none of the measure.
	const points = dayPoints(days, metric);
	const average = periodAverage(points, today);
	const averageLabel = thisPeriodAverageLabel(average, fmt.value);
	const previousTotal =
		metric === "tokens" ? previous.tokens : previous.notionalCost;
	const previousAverage = sameTimeOfDay
		? yesterdayByThisTimeLabel(previousTotal, fmt.value)
		: previousAverageLabel(previousTotal, days.length, fmt.value);
	const summary = dailySummary(
		title,
		stackName,
		points,
		fmt.value,
		previousAverage === null ? [averageLabel] : [averageLabel, previousAverage],
	);
	// Built only when the reader opens the disclosure (see ChartTable).
	const table = () =>
		bySource
			? seriesTable(
					sourceStack.rows,
					sourceStack.keys,
					sourceStack.displayKey,
					fmt.value,
					true,
				)
			: stackBy === "model"
				? seriesTable(stacks.rows, legendKeys, labelFor, fmt.value, true)
				: byBucket
					? seriesTable(
							bucketRows,
							bucketKeys,
							tokenBucketLabel,
							fmt.value,
							true,
						)
					: seriesTable(
							totalRows(days, metric, TOTAL_KEY),
							[TOTAL_KEY],
							labelFor,
							fmt.value,
							false,
						);

	/** The grid, both axes and the tooltip every daily chart shares. */
	const chartFrame = (
		tooltip: ReactElement,
		cursor: object = TOOLTIP_CURSOR,
	) => (
		<>
			<CartesianGrid {...GRID_STYLE} vertical={false} />
			<XAxis
				dataKey="date"
				{...AXIS_STYLE}
				ticks={axis.ticks}
				tickFormatter={axis.format}
				interval={0}
			/>
			<YAxis
				tickFormatter={fmt.axis}
				{...AXIS_STYLE}
				width={MONEY_AXIS_WIDTH}
			/>
			<Tooltip cursor={cursor} content={tooltip} />
			{average !== null && (
				<ReferenceLine
					// A mean is never above the tallest day, but the float sum can land a hair over it (three
					// $0.10 days average 0.10000000000000002, above the $0.10 top tick), and recharts drops a
					// line past the axis by default. "visible" keeps it; it never needs the axis grown.
					y={average}
					ifOverflow="visible"
					stroke={THIS_PERIOD_COLOR}
				/>
			)}
			{previousAverage !== null && (
				<ReferenceLine
					y={previousTotal / days.length}
					// The axis grows to hold the line when it sits above every bar.
					ifOverflow="extendDomain"
					stroke={REFERENCE_COLOR}
					strokeDasharray={PREVIOUS_DASH}
				/>
			)}
		</>
	);

	/** Bars stacked bottom to top in `keys` order, colored by rank in `namedKeys`. */
	const stackedChart = (
		rows: SeriesRow[],
		keys: string[],
		namedKeys: string[],
		displayKey: (key: string) => string,
	) => {
		const tooltip = (
			<StackedTooltip
				displayKey={displayKey}
				hoveredKey={hoveredKey}
				formatValue={fmt.value}
			/>
		);
		return areas ? (
			<AreaChart
				accessibilityLayer={false}
				data={rows}
				margin={CHART_MARGIN}
				onMouseLeave={() => setHoveredKey(null)}
				onClick={onAreaChartClick}
				style={{ cursor: "pointer" }}
			>
				{chartFrame(tooltip, AREA_CURSOR)}
				{keys.map((key) => (
					<Area
						key={key}
						type="linear"
						dataKey={key}
						stackId="a"
						stroke="none"
						fill={stackColorFor(key, namedKeys)}
						fillOpacity={1}
						name={displayKey(key)}
						onMouseEnter={() => setHoveredKey(key)}
						dot={false}
						activeDot={false}
						isAnimationActive={false}
					/>
				))}
			</AreaChart>
		) : (
			<BarChart
				accessibilityLayer={false}
				data={rows}
				margin={CHART_MARGIN}
				onMouseLeave={() => setHoveredKey(null)}
				style={{ cursor: "pointer" }}
			>
				{chartFrame(tooltip)}
				{keys.map((key) => (
					<Bar
						key={key}
						dataKey={key}
						stackId="a"
						fill={stackColorFor(key, namedKeys)}
						name={displayKey(key)}
						onMouseEnter={() => setHoveredKey(key)}
						onClick={onBarClick}
						isAnimationActive={false}
					/>
				))}
			</BarChart>
		);
	};

	return (
		<Card label={title} id={SECTION_IDS.dailyCost}>
			<CardHeader>
				<SectionHeader
					title={title}
					caption={
						<span
							style={{
								fontSize: "0.7rem",
								fontWeight: 500,
								color: "var(--color-text-subtle)",
							}}
						>
							{metric === "tokens"
								? "Tokens are counted, not billed."
								: "Notional: tokens x published rates."}
						</span>
					}
				/>
				<div
					style={{
						display: "flex",
						alignItems: "center",
						gap: "0.75rem",
						flexWrap: "wrap",
					}}
				>
					<MeasureToggle
						label="Stack"
						value={stackBy}
						onChange={setStackBy}
						options={STACK_OPTIONS}
					/>
					{stackBy !== "none" && (
						<MeasureToggle
							label="Chart"
							value={shape}
							onChange={setShape}
							options={SHAPE_OPTIONS}
						/>
					)}
					<MeasureToggle
						label="Measure"
						value={metric}
						onChange={setMetric}
						options={MEASURE_OPTIONS}
					/>
					<DayJumpInput
						selectedDay={selectedDay}
						onDaySelect={setSelectedDay}
						inputRef={dayInput}
						first={first}
						last={last}
					/>
					<span
						style={{ fontSize: "0.75rem", color: "var(--color-text-subtle)" }}
					>
						{windowLabel}
					</span>
				</div>
			</CardHeader>
			{!hasAny ? (
				<p
					style={{
						color: "var(--color-text-subtle)",
						fontSize: "0.8125rem",
						margin: 0,
					}}
				>
					No usage recorded in this window.
				</p>
			) : showPie ? (
				<SharePie
					shares={shares}
					displayKey={bySource ? sourceStack.displayKey : labelFor}
					formatValue={fmt.value}
					label={`Share of ${metric} by ${bySource ? "source" : "model"}`}
					colorKeys={bySource ? sourceStack.colorKeys : undefined}
				/>
			) : (
				<>
					<DrillDownHint selectedDay={selectedDay} areas={areas} />
					<div role="img" aria-label={summary}>
						<ResponsiveContainer
							width="100%"
							height={CHART_HEIGHT}
							initialDimension={INITIAL_DIMENSION}
						>
							{stackBy === "model" ? (
								stackedChart(stacks.rows, renderKeys, stacks.keys, labelFor)
							) : bySource ? (
								stackedChart(
									sourceStack.rows,
									sourceStack.keys,
									sourceStack.colorKeys,
									sourceStack.displayKey,
								)
							) : byBucket ? (
								stackedChart(
									bucketRows,
									bucketKeys,
									bucketKeys,
									tokenBucketLabel,
								)
							) : (
								<BarChart
									accessibilityLayer={false}
									data={totalRows(days, metric, TOTAL_KEY)}
									margin={CHART_MARGIN}
									style={{ cursor: "pointer" }}
								>
									{chartFrame(
										<StackedTooltip
											displayKey={labelFor}
											hoveredKey={TOTAL_KEY}
											formatValue={fmt.value}
										/>,
									)}
									<Bar
										dataKey={TOTAL_KEY}
										shape={<RoundedBar />}
										onClick={onBarClick}
										isAnimationActive={false}
									>
										{days.map((day) => (
											<Cell
												key={day.day}
												fill={
													day.day === selectedDay
														? CHART_COLORS.selected
														: CHART_COLORS.accent
												}
											/>
										))}
									</Bar>
								</BarChart>
							)}
						</ResponsiveContainer>
					</div>
					<ul
						aria-label="Period averages"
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
						<AverageEntry color={THIS_PERIOD_COLOR} label={averageLabel} />
						{previousAverage !== null && (
							<AverageEntry
								color={REFERENCE_COLOR}
								dash={PREVIOUS_DASH}
								label={previousAverage}
							/>
						)}
					</ul>
					{stackBy === "model" && (
						<StackedSeriesLegend stackKeys={legendKeys} displayKey={labelFor} />
					)}
					{bySource && (
						<StackedSeriesLegend
							stackKeys={sourceStack.keys}
							displayKey={sourceStack.displayKey}
							colorKeys={sourceStack.colorKeys}
						/>
					)}
					{byBucket && (
						<StackedSeriesLegend
							stackKeys={bucketKeys}
							displayKey={tokenBucketLabel}
						/>
					)}
					<ChartTable title={`${title} data table`} table={table} />
				</>
			)}
			{detail && (
				<DayDetail
					day={detail}
					labelFor={labelFor}
					loadResponses={loadDay}
					previousDay={days[detailIndex - 1]?.day ?? null}
					nextDay={days[detailIndex + 1]?.day ?? null}
					onStep={setSelectedDay}
					onClose={closeDetail}
					fallbackFocus={dayInput}
					keepFocusOnFallback
				/>
			)}
		</Card>
	);
}
