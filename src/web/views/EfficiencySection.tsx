// Efficiency for the window, ported from the forked dashboard's per-person Efficiency section:
// how much of the input came from the prompt cache, how big a response is on average, and how
// much of what the model wrote was reasoning, and how often a response called a tool and which
// tools (by name only, never what was sent to them). A window with no responses gets an honest empty
// state rather than a row of zeros, which would read as "measured, and nothing happened".
import {
	type DayBucket,
	type DayToolCounts,
	type Efficiency,
	efficiencyOf,
	type TokenMix,
} from "../../usage-payload";
import { Card } from "../components/Card";
import { KpiCard } from "../components/KpiCard";
import { SectionHeader } from "../components/SectionHeader";
import { TONE_COLOR } from "../components/TrendBadge";
import {
	cacheHitReading,
	inputReading,
	type Reading,
} from "../lib/efficiencyReading";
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

export function EfficiencySection({
	mix,
	days,
	toolDays,
	windowLabel,
}: {
	mix: TokenMix;
	/** The window's days, for the Efficiency over time chart. */
	days: DayBucket[];
	/** The window's per-day tool counts, in the order of `days`. */
	toolDays: DayToolCounts[];
	windowLabel: string;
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
					<TokenTotals mix={mix} />
					<ReadingNote />
					{efficiency.toolsReported && <TopTools tools={efficiency.topTools} />}
				</>
			)}
		</Card>
	);
}
