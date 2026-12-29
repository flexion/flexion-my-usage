// The model drawer (myusage-gow.39): one model's, or a family's, daily trend over the window, in
// the right-edge drawer the day and session details use (components/Drawer.tsx). It is rendered
// only while a model is open, so its series is built then and not before. Its figures, a small
// bar chart of the model alone with a Cost | Tokens toggle and the calendar-aware axis, and the
// chart's text alternative (a sentence and a data table) are all from the window's days, which
// the page already holds. A family is its versions summed per day, with the versions listed.
import { type CSSProperties, useState } from "react";
import {
	Bar,
	BarChart,
	CartesianGrid,
	ResponsiveContainer,
	Tooltip,
	XAxis,
	YAxis,
} from "recharts";
import type { DayBucket, RateCard } from "../../usage-payload";
import { ChartTable } from "../components/ChartTable";
import { Drawer } from "../components/Drawer";
import { MEASURE_OPTIONS, MeasureToggle } from "../components/MeasureToggle";
import { ModelList } from "../components/ModelList";
import {
	ListPriceBadge,
	NoRateBadge,
	OverrideBadge,
} from "../components/RateBadges";
import { RatesBlock } from "../components/RatesBlock";
import { type Metric, metricFormatters } from "../lib/chartMeasure";
import { dailySummary } from "../lib/chartSummary";
import {
	AXIS_STYLE,
	CHART_COLORS,
	GRID_STYLE,
	TOOLTIP_CURSOR,
} from "../lib/chartTheme";
import { dateAxis } from "../lib/dateAxis";
import { formatCurrency, formatInt, formatTokens } from "../lib/formatters";
import type { ModelFamily } from "../lib/modelFamily";
import { sharePct } from "../lib/modelRanking";
import {
	daysUsed,
	heaviestDay,
	metricValue,
	modelSeries,
} from "../lib/modelSeries";
import type { ModelRow } from "../lib/modelStacks";
import { StackedTooltip } from "../lib/stackedSeries";

const CHART_HEIGHT = 160;

/** The bars' series key. The tooltip names the series by the drawer's title, not by this. */
const VALUE_KEY = "value";

/** Rendered size before the browser reports the real one - and the size under test. */
const INITIAL_DIMENSION = { width: 360, height: CHART_HEIGHT };

const CHART_MARGIN = { top: 4, right: 4, left: 0, bottom: 4 };

/** The most ticks the drawer's narrow chart has room to label. */
const MAX_TICKS = 6;

const DT: CSSProperties = { color: "var(--color-text-subtle)" };
const DD: CSSProperties = { margin: 0, fontFamily: "var(--font-mono)" };

export function ModelDetail({
	title,
	rows,
	days,
	rates,
	labelFor,
	onClose,
}: {
	/** The row's visible label: the model's label, or the family's name. */
	title: string;
	/** The model's row, or a family's version rows. */
	rows: ModelRow[];
	/** Every day of the window. */
	days: DayBucket[];
	/** The data route's rate cards: the rates each model was priced with. */
	rates: RateCard[];
	labelFor: (key: string) => string;
	/** The window's models grouped as the By Model table has them: the search lists from these. */
	families: ModelFamily[];
	/** A search match was pressed: the model's key, or the family's name. */
	onSwitch: (id: string) => void;
	onClose: () => void;
}) {
	const [metric, setMetric] = useState<Metric>("cost");
	const fmt = metricFormatters(metric);
	const series = modelSeries(
		days,
		rows.map((row) => row.key),
	);
	const points = series.map((day) => ({
		day: day.day,
		value: metricValue(day, metric),
	}));
	const bars = points.map((point) => ({
		day: point.day,
		[VALUE_KEY]: point.value,
	}));
	const sum = (pick: (row: ModelRow) => number) =>
		rows.reduce((total, row) => total + pick(row), 0);
	const cost = sum((row) => row.notionalCost);
	const tokens = sum((row) => row.tokens);
	const responses = sum((row) => row.responses);
	const unpriced = sum((row) => row.unpricedTokens);
	const overridden = rows.some((row) => row.overridden);
	const listPriced = rows.some((row) => row.listPriced);
	const windowTotal = days.reduce(
		(total, day) =>
			total + (metric === "tokens" ? day.tokens : day.notionalCost),
		0,
	);
	const heaviest = heaviestDay(series, metric);
	const axis = dateAxis(
		series.map((day) => day.day),
		MAX_TICKS,
	);
	const name = `${fmt.title("Daily")} of ${title}`;
	const stats: [string, string][] = [
		["Cost", formatCurrency(cost)],
		["Responses", formatInt(responses)],
		["Tokens", formatTokens(tokens)],
		[
			"Share of window",
			sharePct(metric === "tokens" ? tokens : cost, windowTotal),
		],
		["Days used", `${daysUsed(series)} of ${series.length}`],
		[
			"Heaviest day",
			heaviest
				? `${heaviest.day} - ${fmt.value(metricValue(heaviest, metric))}`
				: "-",
		],
	];
	return (
		<Drawer
			ariaLabel={`Model ${title}`}
			heading={
				<>
					<span style={{ fontFamily: "var(--font-mono)" }}>{title}</span>
					{" - "}
					{formatCurrency(cost)}, {formatTokens(tokens)} tokens,{" "}
					{formatInt(responses)} responses
				</>
			}
			onClose={onClose}
		>
			{(unpriced > 0 || overridden || listPriced) && (
				<p style={{ margin: "0 0 0.5rem" }}>
					{unpriced > 0 && <NoRateBadge tokens={unpriced} />}
					{overridden && <OverrideBadge />}
					{listPriced && <ListPriceBadge />}
				</p>
			)}
			<dl
				style={{
					display: "grid",
					gridTemplateColumns: "auto 1fr",
					gap: "0.2rem 1rem",
					margin: "0 0 0.75rem",
				}}
			>
				{stats.map(([term, value]) => (
					<div key={term} style={{ display: "contents" }}>
						<dt style={DT}>{term}</dt>
						<dd style={DD}>{value}</dd>
					</div>
				))}
			</dl>
			<MeasureToggle
				label="Measure"
				value={metric}
				onChange={setMetric}
				options={MEASURE_OPTIONS}
			/>
			<div
				role="img"
				aria-label={dailySummary(name, null, points, fmt.value)}
				style={{ marginTop: "0.5rem" }}
			>
				<ResponsiveContainer
					width="100%"
					height={CHART_HEIGHT}
					initialDimension={INITIAL_DIMENSION}
				>
					<BarChart
						accessibilityLayer={false}
						data={bars}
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
						<YAxis tickFormatter={fmt.axis} {...AXIS_STYLE} width={56} />
						<Tooltip
							cursor={TOOLTIP_CURSOR}
							content={
								<StackedTooltip
									displayKey={() => title}
									hoveredKey={VALUE_KEY}
									formatValue={fmt.value}
								/>
							}
						/>
						<Bar
							dataKey={VALUE_KEY}
							fill={CHART_COLORS.accent}
							radius={[3, 3, 0, 0]}
							isAnimationActive={false}
						/>
					</BarChart>
				</ResponsiveContainer>
			</div>
			<ChartTable
				title={`${fmt.title("Daily")} data table`}
				table={() => ({
					head: ["Day", title],
					rows: points.map((point) => [point.day, fmt.value(point.value)]),
				})}
			/>
			<RatesBlock rows={rows} rates={rates} labelFor={labelFor} />
			{rows.length > 1 && (
				<>
					<h4 style={{ margin: "1rem 0 0.25rem", fontSize: "0.8125rem" }}>
						Versions
					</h4>
					<ModelList
						models={rows}
						labelFor={labelFor}
						showResponses
						label="Versions"
					/>
				</>
			)}
		</Drawer>
	);
}
