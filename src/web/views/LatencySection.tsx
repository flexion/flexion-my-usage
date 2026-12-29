// Response latency for the window: how long a model took to answer, as p50, p95 and p99 per
// model, then the same three over every timed response of the window with the models pooled, as
// tiles above the table. A source that does not record response times is listed as "not reported" beside the
// ones that do, never as a zero, and a window where none does says so instead of drawing an
// empty table. Sources time a response differently (see the caption), so the figures pool them
// and say that they do.
import type { CSSProperties } from "react";
import type { LatencyUsage } from "../../usage-payload";
import { sourceLabel } from "../../usage-source";
import { Card } from "../components/Card";
import { KpiCard } from "../components/KpiCard";
import { SectionHeader } from "../components/SectionHeader";
import { formatDuration, formatInt } from "../lib/formatters";
import { modelKey } from "../lib/modelStacks";
import { SECTION_IDS } from "../sections";

const TH: CSSProperties = {
	padding: "0.5rem 0.75rem",
	fontSize: "0.68rem",
	fontWeight: 600,
	letterSpacing: "0.06em",
	textTransform: "uppercase",
	color: "var(--color-text-subtle)",
	borderBottom: "1px solid var(--color-border)",
	textAlign: "right",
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

export function LatencySection({
	latency,
	labelFor,
	windowLabel,
}: {
	latency: LatencyUsage;
	labelFor: (key: string) => string;
	windowLabel: string;
}) {
	const { sources, byModel, overall } = latency;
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
					<table
						style={{
							width: "100%",
							borderCollapse: "collapse",
							marginTop: "0.75rem",
						}}
					>
						<thead>
							<tr>
								<th style={{ ...TH, textAlign: "left" }}>Model</th>
								<th style={TH}>Responses</th>
								<th style={TH}>p50</th>
								<th style={TH}>p95</th>
								<th style={TH}>p99</th>
							</tr>
						</thead>
						<tbody>
							{byModel.map((entry) => (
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
				</>
			)}
		</Card>
	);
}
