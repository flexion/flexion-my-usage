// The token counts behind the Efficiency ratios (myusage-gow.35): each bucket's sum for the
// window and its share of the total. TokenMix already carries every sum, so this only adds them
// up and shares them out.
import type { TokenMix } from "../../usage-payload";
import { toPercentShares } from "./percentShare";

export interface TokenTotalRow {
	label: string;
	/** Null for Reasoning when no response in the window reported it separately: not 0. */
	tokens: number | null;
	/** Percent of the total, in tenths; null when there are no tokens to share out or no figure. */
	share: number | null;
}

export interface TokenTotals {
	rows: TokenTotalRow[];
	/** The buckets added up. A bucket that is not reported adds nothing. */
	total: number;
}

export function tokenTotalsOf(mix: TokenMix): TokenTotals {
	const reasoning = mix.reasoningReportedResponses > 0 ? mix.reasoning : null;
	const buckets: [string, number | null][] = [
		["Input", mix.input],
		["Cache read", mix.cacheRead],
		["Cache write", mix.cacheWrite],
		["Output", mix.output],
		["Reasoning", reasoning],
	];
	const measured = new Map<string, number>();
	for (const [label, tokens] of buckets) {
		if (tokens !== null) measured.set(label, tokens);
	}
	const total = [...measured.values()].reduce((a, b) => a + b, 0);
	const shares = new Map(
		total === 0
			? []
			: toPercentShares(measured).map((s) => [s.key, s.percent] as const),
	);
	return {
		rows: buckets.map(([label, tokens]) => ({
			label,
			tokens,
			share: shares.get(label) ?? null,
		})),
		total,
	};
}
