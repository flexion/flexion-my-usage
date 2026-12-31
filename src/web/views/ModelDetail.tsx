// The model drawer (myusage-gow.39): one model's, or a family's, daily trend over the window, in
// the right-edge drawer the day and session details use (components/Drawer.tsx). It is rendered
// only while a model is open, so its series is built then and not before. Its figures, a small
// bar chart of the model alone with a Cost | Tokens toggle and the calendar-aware axis, and the
// chart's text alternative (a sentence and a data table) are all from the window's days, which
// the page already holds. A family is its versions summed per day, with the versions listed.
import { type CSSProperties, useRef, useState } from "react";
import {
	Bar,
	BarChart,
	CartesianGrid,
	ResponsiveContainer,
	Tooltip,
	XAxis,
	YAxis,
} from "recharts";
import type { DayBucket, PricedTokens, RateCard } from "../../usage-payload";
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
	MONEY_AXIS_WIDTH,
	TOOLTIP_CURSOR,
} from "../lib/chartTheme";
import { costMixOf } from "../lib/costMix";
import { dateAxis } from "../lib/dateAxis";
import { formatCurrency, formatInt, formatTokens } from "../lib/formatters";
import type { ModelFamily } from "../lib/modelFamily";
import { sharePct } from "../lib/modelRanking";
import { findModels, searchWords } from "../lib/modelSearch";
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

const SEARCH_LABEL: CSSProperties = {
	display: "flex",
	flexDirection: "column",
	gap: "0.25rem",
	margin: "0 0 0.5rem",
	color: "var(--color-text-subtle)",
};
const SEARCH_FIELD: CSSProperties = {
	padding: "0.3rem 0.5rem",
	fontSize: "0.8125rem",
	background: "var(--color-surface-2)",
	color: "var(--color-text)",
	border: "1px solid var(--color-border)",
	borderRadius: "var(--radius-sm)",
};
const MATCH_BUTTON: CSSProperties = {
	display: "block",
	width: "100%",
	textAlign: "left",
	padding: "0.2rem 0.25rem",
	fontSize: "0.8125rem",
	fontFamily: "var(--font-mono)",
	background: "transparent",
	color: "var(--color-text-muted)",
	border: "none",
	borderRadius: "var(--radius-sm)",
	cursor: "pointer",
};

const DT: CSSProperties = { color: "var(--color-text-subtle)" };
const DD: CSSProperties = { margin: 0, fontFamily: "var(--font-mono)" };

export function ModelDetail({
	title,
	spokenTitle = title,
	rows,
	days,
	rates,
	pricedTokens,
	labelFor,
	families,
	onSwitch,
	onClose,
}: {
	/** The row's visible label: the model's label, or the family's name. */
	title: string;
	/** What assistive technology calls the drawer: the title, or the title and "family" where a version has the same one. */
	spokenTitle?: string;
	/** The model's row, or a family's version rows. */
	rows: ModelRow[];
	/** Every day of the window. */
	days: DayBucket[];
	/** The data route's rate cards: the rates each model was priced with. */
	rates: RateCard[];
	/** The data route's tokens over each model's priced responses: `rates` turn them into dollars. */
	pricedTokens: PricedTokens[];
	labelFor: (key: string) => string;
	/** The window's models grouped as the By Model table has them: the search lists from these. */
	families: ModelFamily[];
	/** A search match was pressed: the model's key, or the family's name. */
	onSwitch: (id: string) => void;
	onClose: () => void;
}) {
	const [metric, setMetric] = useState<Metric>("cost");
	const [query, setQuery] = useState("");
	const searchField = useRef<HTMLInputElement>(null);
	const found = findModels(families, query, labelFor);
	const fmt = metricFormatters(metric);
	const mix = costMixOf(rows, pricedTokens, rates);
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
			ariaLabel={`Model ${spokenTitle}`}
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
			<label style={SEARCH_LABEL}>
				Find a model
				<input
					type="text"
					ref={searchField}
					value={query}
					onChange={(event) => setQuery(event.target.value)}
					autoComplete="off"
					style={SEARCH_FIELD}
				/>
			</label>
			{found.length > 0 && (
				<ul
					aria-label="Matching models"
					style={{ listStyle: "none", margin: "0 0 0.75rem", padding: 0 }}
				>
					{found.map((match) => (
						<li key={`${match.kind}:${match.id}`}>
							<button
								type="button"
								onClick={() => {
									// The pressed button goes with the list, so focus returns to the
									// field first: if the match is the model already open that is where
									// it stays, and if not the switch hands focus on from there.
									searchField.current?.focus({ preventScroll: true });
									onSwitch(match.id);
									setQuery("");
								}}
								// Named apart from a version of the same text; the text leads the name.
								aria-label={match.spokenName}
								style={{
									...MATCH_BUTTON,
									fontWeight: match.kind === "family" ? 600 : 400,
								}}
							>
								{match.label}
							</button>
						</li>
					))}
				</ul>
			)}
			{found.length === 0 && searchWords(query).length > 0 && (
				<p style={{ margin: "0 0 0.75rem", color: "var(--color-text-subtle)" }}>
					No model matches
				</p>
			)}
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
						<YAxis
							tickFormatter={fmt.axis}
							{...AXIS_STYLE}
							width={MONEY_AXIS_WIDTH}
						/>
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
			<h4 style={{ margin: "1rem 0 0.25rem", fontSize: "0.8125rem" }}>
				Where the cost goes
			</h4>
			{mix ? (
				<ul
					aria-label="Where the cost goes"
					style={{ listStyle: "none", margin: 0, padding: 0 }}
				>
					{mix.parts.map((part) => (
						<li
							key={part.key}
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
									display: "inline-flex",
									alignItems: "center",
									gap: 6,
									color: "var(--color-text-muted)",
								}}
							>
								<span
									aria-hidden="true"
									style={{
										width: 10,
										height: 10,
										borderRadius: 2,
										background: part.color,
									}}
								/>
								{part.label}
							</span>
							<span className="tabular-nums">{formatCurrency(part.cost)}</span>
							<span
								className="tabular-nums"
								style={{ minWidth: "3.5rem", textAlign: "right" }}
							>
								{part.percent.toFixed(1)}%
							</span>
						</li>
					))}
				</ul>
			) : (
				<p style={{ margin: 0, color: "var(--color-text-subtle)" }}>
					Nothing to split: no priced response of this model has a cost.
				</p>
			)}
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
