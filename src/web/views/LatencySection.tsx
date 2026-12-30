// Response latency for the window: how long a model took to answer, as p50, p95 and p99 per
// model, then the same three over every timed response of the window with the models pooled, as
// tiles above the table, a chart of the timed responses by how long they took (seven fixed
// buckets, counted by the server), and a second table by cache behaviour. A source that does not record response times is listed as "not reported" beside the
// ones that do, never as a zero, and a window where none does says so instead of drawing an
// empty table. Sources time a response differently (see the caption), so the figures pool them
// and say that they do.
import type { CSSProperties } from "react";
import {
	Bar,
	BarChart,
	CartesianGrid,
	LabelList,
	ResponsiveContainer,
	XAxis,
	YAxis,
} from "recharts";
import type { CacheBehavior, LatencyUsage } from "../../usage-payload";
import { sourceLabel } from "../../usage-source";
import { Card } from "../components/Card";
import { ChartTable } from "../components/ChartTable";
import { KpiCard } from "../components/KpiCard";
import { SectionHeader } from "../components/SectionHeader";
import { SortHeader } from "../components/SortHeader";
import { TableScroller } from "../components/TableScroller";
import { AXIS_STYLE, CHART_COLORS, GRID_STYLE } from "../lib/chartTheme";
import { formatDuration, formatInt } from "../lib/formatters";
import {
	LATENCY_SORT_PARAM,
	type LatencySortKey,
	nextLatencySort,
	sortModelLatency,
} from "../lib/latency";
import {
	LATENCY_BUCKET_LABELS,
	LATENCY_BUCKET_TITLE,
	latencyBucketSummary,
	latencyBucketTable,
} from "../lib/latencyBuckets";
import { modelKey } from "../lib/modelStacks";
import { sameSort } from "../lib/tableSort";
import { useUrlParam } from "../lib/useUrlParam";
import { SECTION_IDS } from "../sections";

const COLUMNS: { key: LatencySortKey; title: string; left?: boolean }[] = [
	{ key: "model", title: "Model", left: true },
	{ key: "responses", title: "Responses" },
	{ key: "p50", title: "p50" },
	{ key: "p95", title: "p95" },
	{ key: "p99", title: "p99" },
];

const CACHE_LABELS: Record<CacheBehavior, string> = {
	none: "No cache",
	hit: "Cache hit",
	mixed: "Mixed",
	miss: "Cache miss",
};

const CACHE_COLUMNS = ["Behaviour", "Responses", "p50", "p95", "p99"];

const TH: CSSProperties = {
	padding: "0.5rem 0.75rem",
	fontSize: "0.68rem",
	fontWeight: 600,
	letterSpacing: "0.06em",
	textTransform: "uppercase",
	color: "var(--color-text-subtle)",
	borderBottom: "1px solid var(--color-border)",
};

const TD: CSSProperties = {
	padding: "0.55rem 0.75rem",
	borderBottom: "1px solid var(--color-border)",
	fontFamily: "var(--font-mono)",
	fontSize: "0.8125rem",
	textAlign: "right",
};

const NOTE: CSSProperties = {
	margin: "0.25rem 0 0",
	fontSize: "0.75rem",
	color: "var(--color-text-subtle)",
};

const SOURCES: CSSProperties = {
	...NOTE,
	paddingLeft: "1rem",
};

const CHART_HEIGHT = 240;

/** Rendered size before the browser reports the real one - and the size under test. */
const INITIAL_DIMENSION = { width: 720, height: CHART_HEIGHT };

const CHART_MARGIN = { top: 20, right: 8, left: 0, bottom: 4 };

/** The timed responses by how long they took: one bar per bucket, all seven always drawn. */
function ResponseTimeDistribution({ counts }: { counts: number[] }) {
	return (
		<section aria-label={LATENCY_BUCKET_TITLE} style={{ marginTop: "1.25rem" }}>
			<p
				style={{
					margin: "0 0 0.5rem",
					fontSize: "0.8125rem",
					color: "var(--color-text-subtle)",
				}}
			>
				{LATENCY_BUCKET_TITLE}
			</p>
			<div role="img" aria-label={latencyBucketSummary(counts)}>
				<ResponsiveContainer
					width="100%"
					height={CHART_HEIGHT}
					initialDimension={INITIAL_DIMENSION}
				>
					<BarChart
						accessibilityLayer={false}
						data={counts.map((count, i) => ({
							bucket: LATENCY_BUCKET_LABELS[i],
							Responses: count,
						}))}
						margin={CHART_MARGIN}
					>
						<CartesianGrid {...GRID_STYLE} vertical={false} />
						<XAxis dataKey="bucket" interval={0} {...AXIS_STYLE} />
						<YAxis allowDecimals={false} {...AXIS_STYLE} width={44} />
						<Bar
							dataKey="Responses"
							fill={CHART_COLORS.accent}
							radius={[3, 3, 0, 0]}
							isAnimationActive={false}
						>
							<LabelList
								dataKey="Responses"
								position="top"
								fill={CHART_COLORS.tickText}
								fontSize={11}
							/>
						</Bar>
					</BarChart>
				</ResponsiveContainer>
			</div>
			<ChartTable
				title={`${LATENCY_BUCKET_TITLE} data table`}
				table={() => latencyBucketTable(counts)}
			/>
		</section>
	);
}

export function LatencySection({
	latency,
	labelFor,
	windowLabel,
}: {
	latency: LatencyUsage;
	labelFor: (key: string) => string;
	windowLabel: string;
}) {
	const { sources, byModel, overall, buckets, byCacheBehavior } = latency;
	// The sort is in the address (myusage-gow.74), not state here: the dashboard is swapped for a
	// loading skeleton at every window or source pick, which unmounts this section. A press is the
	// same place drawn differently, so it rewrites the current history entry.
	const [sort, chooseSort] = useUrlParam(
		LATENCY_SORT_PARAM.read,
		LATENCY_SORT_PARAM.write,
		sameSort,
	);
	const sourceList = (
		<ul style={SOURCES}>
			{sources.map((entry) => (
				<li key={entry.source}>
					{sourceLabel(entry.source)}:{" "}
					{entry.timed === 0
						? "not reported"
						: `${formatInt(entry.timed)} of ${formatInt(entry.responses)} responses`}
				</li>
			))}
		</ul>
	);
	return (
		<Card label="Response latency" id={SECTION_IDS.latency}>
			<SectionHeader title="Response latency" />
			{sources.length === 0 ? (
				<p style={NOTE}>No responses in this window.</p>
			) : overall === null ? (
				<>
					<p style={NOTE}>
						No source in this window reports how long a response took, so there
						is nothing to show.
					</p>
					{sourceList}
				</>
			) : (
				<>
					<p style={NOTE}>
						{windowLabel}: how long each model took to answer, over the
						responses with a recorded time.
					</p>
					<p style={NOTE}>
						Figures pool every source that reports a time, and sources time a
						response differently: opencode from its creation to completion,
						Claude Code from the prompt or tool result to the response's last
						line.
					</p>
					{sourceList}
					<div
						style={{
							display: "flex",
							flexWrap: "wrap",
							gap: "1.25rem",
							marginTop: "1rem",
						}}
					>
						{(
							[
								["Overall p50", overall.p50],
								["Overall p95", overall.p95],
								["Overall p99", overall.p99],
							] as const
						).map(([label, ms]) => (
							<KpiCard
								key={label}
								label={label}
								value={formatDuration(ms)}
								sub={`over ${formatInt(overall.responses)} timed ${overall.responses === 1 ? "response" : "responses"}`}
							/>
						))}
					</div>
					<ResponseTimeDistribution counts={buckets} />
					<TableScroller name="Response latency by model">
						<table
							aria-label="Response latency by model"
							style={{
								width: "100%",
								borderCollapse: "collapse",
							}}
						>
							<thead>
								<tr>
									{COLUMNS.map(({ key, title, left }) => (
										<SortHeader
											key={key}
											title={title}
											left={left}
											direction={sort?.key === key ? sort.direction : null}
											onSort={() =>
												chooseSort(nextLatencySort(sort, key), "replace")
											}
										/>
									))}
								</tr>
							</thead>
							<tbody>
								{sortModelLatency(byModel, sort, labelFor).map((entry) => (
									<tr key={modelKey(entry)}>
										<td style={{ ...TD, textAlign: "left" }}>
											{labelFor(modelKey(entry))}
										</td>
										<td style={TD}>{formatInt(entry.responses)}</td>
										<td style={TD}>{formatDuration(entry.p50)}</td>
										<td style={TD}>{formatDuration(entry.p95)}</td>
										<td style={TD}>{formatDuration(entry.p99)}</td>
									</tr>
								))}
							</tbody>
						</table>
					</TableScroller>
					<p style={{ ...NOTE, marginTop: "1.25rem" }}>By cache behaviour</p>
					<p style={NOTE}>
						No cache: the response read no cache tokens and wrote none. Cache
						hit: under 10% of its cache tokens were writes. Mixed: 10% to 80% of
						its cache tokens were writes. Cache miss: over 80% of its cache
						tokens were writes. Only responses with a recorded time are counted.
					</p>
					<TableScroller name="Response latency by cache behaviour">
						<table
							aria-label="Response latency by cache behaviour"
							style={{ width: "100%", borderCollapse: "collapse" }}
						>
							<thead>
								<tr>
									{CACHE_COLUMNS.map((title, i) => (
										<th
											key={title}
											style={{ ...TH, textAlign: i === 0 ? "left" : "right" }}
										>
											{title}
										</th>
									))}
								</tr>
							</thead>
							<tbody>
								{byCacheBehavior.map((entry) => (
									<tr key={entry.behavior}>
										<td style={{ ...TD, textAlign: "left" }}>
											{CACHE_LABELS[entry.behavior]}
										</td>
										<td style={TD}>{formatInt(entry.responses)}</td>
										<td style={TD}>{formatDuration(entry.p50)}</td>
										<td style={TD}>{formatDuration(entry.p95)}</td>
										<td style={TD}>{formatDuration(entry.p99)}</td>
									</tr>
								))}
							</tbody>
						</table>
					</TableScroller>
				</>
			)}
		</Card>
	);
}
