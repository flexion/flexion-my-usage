// The cost distribution by day, ported from the forked dashboard's Distribution view for one
// person: a histogram of the window's days by notional cost (or tokens, on the Cost | Tokens
// toggle) with the median, mean and p90 day marked, so a heavy day stands out from a typical one.
// Binning and percentiles live in lib/distribution.ts; this draws what it returns.
//
// Days with no usage are left out (the caption says so), so the median is a typical working day,
// not a mix with the days the agent wasn't used. The toggle is this section's own (`dist` in the
// address, apart from the daily chart's `metric`): the daily chart's measure is that card's, and a
// histogram of cost beside a chart of tokens is something the reader can ask for.
import {
	Bar,
	BarChart,
	CartesianGrid,
	LabelList,
	ReferenceLine,
	ResponsiveContainer,
	XAxis,
	YAxis,
} from "recharts";
import type { DayBucket } from "../../usage-payload";
import { Card, CardHeader } from "../components/Card";
import { ChartTable } from "../components/ChartTable";
import { MEASURE_OPTIONS, MeasureToggle } from "../components/MeasureToggle";
import { SectionHeader } from "../components/SectionHeader";
import { type Metric, metricFormatters } from "../lib/chartMeasure";
import { binTable, distributionSummary } from "../lib/chartSummary";
import {
	AXIS_STYLE,
	CHART_COLORS,
	GRID_STYLE,
	P90_COLOR,
	REFERENCE_COLOR,
} from "../lib/chartTheme";
import { type DistributionBin, dayDistribution } from "../lib/distribution";
import { distFromSearch, distSearch } from "../lib/urlChoice";
import { useUrlParam } from "../lib/useUrlParam";
import { SECTION_IDS } from "../sections";

const CHART_HEIGHT = 240;

/** Rendered size before the browser reports the real one - and the size under test. */
const INITIAL_DIMENSION = { width: 720, height: CHART_HEIGHT };

const CHART_MARGIN = { top: 36, right: 8, left: 0, bottom: 4 };

/**
 * How far above the plot a mark's label sits. A bar's count label sits just above its bar, which
 * for the tallest bar is the top of the plot, so the mark labels ride higher to stay clear of it.
 */
const MARK_LABEL_OFFSET = 20;

/** A line drawn over the histogram: the day figures that fall in one bin share one of these. */
interface Mark {
	name: string;
	bin: number;
	color: string;
}

/**
 * The marks as lines: those in the same bin become one, labelled with their names joined in the
 * order given ("Median + Mean"), in the colour of the first, so marks in one bin never print
 * their labels over each other. Marks in neighbouring bins still draw separate lines.
 */
function markLines(marks: Mark[]): Mark[] {
	const lines: Mark[] = [];
	for (const mark of marks) {
		const same = lines.find((line) => line.bin === mark.bin);
		if (same) same.name = `${same.name} + ${mark.name}`;
		else lines.push({ ...mark });
	}
	return lines;
}

function Figure({ label, children }: { label: string; children: string }) {
	return (
		<li style={{ display: "flex", gap: "0.35rem", alignItems: "baseline" }}>
			<span style={{ color: "var(--color-text-subtle)" }}>{label}</span>{" "}
			<strong
				style={{
					fontFamily: "var(--font-mono)",
					fontVariantNumeric: "tabular-nums",
				}}
			>
				{children}
			</strong>
		</li>
	);
}

export function DistributionSection({
	days,
	windowLabel,
}: {
	days: DayBucket[];
	/** The window's name as the caption says it ("Last 7 days", "Month to date"). */
	windowLabel: string;
}) {
	// In the address (myusage-gow.73), not state here: the dashboard is swapped for a loading
	// skeleton at every window or source pick, which unmounts this section. A toggle is the same
	// place drawn differently, so it rewrites the current history entry.
	const [metric, chooseMetric] = useUrlParam(distFromSearch, distSearch);
	const setMetric = (next: Metric) => chooseMetric(next, "replace");
	const fmt = metricFormatters(metric);
	const dist = dayDistribution(days, metric);
	const title = `${metric === "tokens" ? "Tokens" : "Cost"} distribution by day`;
	// Axis positions are bin numbers, not the range text: at a small enough scale two bins print
	// the same range, and a category axis keyed on text would draw them as one.
	const ranges = (dist?.bins ?? []).map(
		(bin: DistributionBin) => `${fmt.axis(bin.from)}-${fmt.axis(bin.to)}`,
	);

	return (
		<Card label={title} id={SECTION_IDS.distribution}>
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
						label="Distribution measure"
						value={metric}
						onChange={setMetric}
						options={MEASURE_OPTIONS}
					/>
					<span
						style={{ fontSize: "0.75rem", color: "var(--color-text-subtle)" }}
					>
						{windowLabel}
					</span>
				</div>
			</CardHeader>
			{dist === null ? (
				<p
					style={{
						color: "var(--color-text-subtle)",
						fontSize: "0.8125rem",
						margin: 0,
					}}
				>
					{metric === "tokens"
						? "No usage recorded in this window."
						: "No cost recorded in this window."}
				</p>
			) : (
				<>
					<ul
						aria-label="Day figures"
						style={{
							display: "flex",
							flexWrap: "wrap",
							gap: "0.5rem 1.5rem",
							listStyle: "none",
							margin: "0 0 0.75rem",
							padding: 0,
							fontSize: "0.8125rem",
						}}
					>
						<Figure label="Median day">{fmt.value(dist.median)}</Figure>
						<Figure label="Mean day">{fmt.value(dist.mean)}</Figure>
						<Figure label="p5 day">{fmt.value(dist.p5)}</Figure>
						<Figure label="p90 day">{fmt.value(dist.p90)}</Figure>
						<Figure label="p95 day">{fmt.value(dist.p95)}</Figure>
						<Figure label="Std dev">{fmt.value(dist.stdDev)}</Figure>
						<Figure label="Heaviest day">
							{`${dist.heaviest.day} ${fmt.value(dist.heaviest.value)}`}
						</Figure>
					</ul>
					<p
						style={{
							margin: "0 0 0.5rem",
							fontSize: "0.75rem",
							color: "var(--color-text-subtle)",
						}}
					>
						{dist.activeDays} {dist.activeDays === 1 ? "day" : "days"} with{" "}
						{metric === "tokens" ? "usage" : "a cost"}; days with none are left
						out.
					</p>
					<div
						role="img"
						aria-label={distributionSummary(
							title,
							dist,
							metric === "tokens" ? "usage" : "a cost",
							fmt.value,
						)}
					>
						<ResponsiveContainer
							width="100%"
							height={CHART_HEIGHT}
							initialDimension={INITIAL_DIMENSION}
						>
							<BarChart
								accessibilityLayer={false}
								data={dist.bins.map((bin, i) => ({ bin: i, Days: bin.count }))}
								margin={CHART_MARGIN}
							>
								<CartesianGrid {...GRID_STYLE} vertical={false} />
								<XAxis
									dataKey="bin"
									tickFormatter={(i: number) => ranges[i] as string}
									{...AXIS_STYLE}
								/>
								<YAxis allowDecimals={false} {...AXIS_STYLE} width={34} />
								<Bar
									dataKey="Days"
									fill={CHART_COLORS.accent}
									radius={[3, 3, 0, 0]}
									isAnimationActive={false}
								>
									<LabelList
										dataKey="Days"
										position="top"
										fill={CHART_COLORS.tickText}
										fontSize={11}
									/>
								</Bar>
								{markLines([
									{
										name: "Median",
										bin: dist.medianBin,
										color: CHART_COLORS.selected,
									},
									{ name: "Mean", bin: dist.meanBin, color: REFERENCE_COLOR },
									{ name: "p90", bin: dist.p90Bin, color: P90_COLOR },
								]).map((line) => (
									<ReferenceLine
										key={line.bin}
										x={line.bin}
										stroke={line.color}
										strokeDasharray="4 3"
										label={{
											value: line.name,
											position: "top",
											offset: MARK_LABEL_OFFSET,
											fill: line.color,
											fontSize: 11,
										}}
									/>
								))}
							</BarChart>
						</ResponsiveContainer>
					</div>
					<ChartTable
						title={`${title} data table`}
						table={() =>
							binTable(
								ranges,
								dist.bins.map((bin) => bin.count),
								metric === "tokens" ? "Token range" : "Cost range",
							)
						}
					/>
				</>
			)}
		</Card>
	);
}
