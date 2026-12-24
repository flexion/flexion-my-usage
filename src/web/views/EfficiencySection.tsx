// Efficiency for the window, ported from the forked dashboard's per-person Efficiency section:
// how much of the input came from the prompt cache, how big a response is on average, and how
// much of what the model wrote was reasoning. A window with no responses gets an honest empty
// state rather than a row of zeros, which would read as "measured, and nothing happened".
import { efficiencyOf, type TokenMix } from "../../usage-payload";
import { Card } from "../components/Card";
import { KpiCard } from "../components/KpiCard";
import { SectionHeader } from "../components/SectionHeader";
import { formatPercent, formatTokens } from "../lib/formatters";

export function EfficiencySection({
	mix,
	windowLabel,
}: {
	mix: TokenMix;
	windowLabel: string;
}) {
	const efficiency = efficiencyOf(mix);
	return (
		<Card label="Efficiency">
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
						sub={`${windowLabel} · cache reads over all input-side tokens`}
					/>
					<KpiCard
						label="Avg input per response"
						value={formatTokens(efficiency.avgInputPerResponse)}
						sub={`${windowLabel} · fresh, cached and cache-write tokens`}
					/>
					<KpiCard
						label="Avg output per response"
						value={formatTokens(efficiency.avgOutputPerResponse)}
						sub={`${windowLabel} · output plus reasoning tokens`}
					/>
					<KpiCard
						label="Reasoning share"
						value={formatPercent(efficiency.reasoningShare)}
						sub={
							efficiency.reasoningReported
								? `${windowLabel} · reasoning over the output of sources that report it`
								: `${windowLabel} · not reported by this window's sources`
						}
					/>
				</div>
			)}
		</Card>
	);
}
