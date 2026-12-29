// The distribution of a window's days by notional cost (or tokens), for the Distribution section.
// The idea is the forked dashboard's Distribution view (lib/distribution.js), cut down to one
// person: a histogram of days, with the median, mean and p90 day marked so a heavy day stands out from
// a typical one. Plain data in, plain data out: no React, so the section only draws what this
// returns.
import { percentile } from "../../percentile";
import type { DayBucket } from "../../usage-payload";
import type { Metric } from "./chartMeasure";

/** The most bars the histogram draws; fewer when there are fewer days than that to spread. */
const MAX_BINS = 10;

export interface DistributionBin {
	/** Inclusive lower edge. */
	from: number;
	/** Upper edge: exclusive, except for the last bin, which holds the heaviest day. */
	to: number;
	count: number;
}

export interface Distribution {
	/** Days with usage, the ones counted. */
	activeDays: number;
	bins: DistributionBin[];
	median: number;
	/** The average day over the days with usage: the figure a budget is made from. */
	mean: number;
	p5: number;
	p90: number;
	p95: number;
	/** Population standard deviation of the days with usage (divides by their count). */
	stdDev: number;
	/** Index into `bins` of the bin holding the median / mean / p90 day's value. */
	medianBin: number;
	meanBin: number;
	p90Bin: number;
	heaviest: { day: string; value: number };
}

/**
 * Bins the window's days by `metric`. Only days with usage count: a quiet day is zero by
 * definition, and counting those would drag the median toward zero for anyone who doesn't use
 * an agent every day, hiding what a typical working day looks like. Null when no day has usage.
 *
 * Bins are equal-width from zero to the heaviest day, so bar positions read as true magnitudes.
 */
export function dayDistribution(
	days: DayBucket[],
	metric: Metric,
): Distribution | null {
	const active = days
		.map((d) => ({
			day: d.day,
			value: metric === "tokens" ? d.tokens : d.notionalCost,
		}))
		.filter((d) => d.value > 0);
	if (active.length === 0) return null;

	const sorted = active.map((d) => d.value).sort((a, b) => a - b);
	const max = sorted[sorted.length - 1] as number;
	const binCount = Math.min(MAX_BINS, active.length);
	const width = max / binCount;
	const binOf = (value: number) =>
		Math.min(binCount - 1, Math.floor(value / width));

	const bins: DistributionBin[] = Array.from({ length: binCount }, (_, i) => ({
		from: i * width,
		to: i === binCount - 1 ? max : (i + 1) * width,
		count: 0,
	}));
	for (const { value } of active)
		(bins[binOf(value)] as DistributionBin).count++;

	// The earliest of equally heavy days: strictly greater only.
	let heaviest = active[0] as { day: string; value: number };
	for (const d of active) if (d.value > heaviest.value) heaviest = d;

	const median = percentile(sorted, 0.5);
	const p90 = percentile(sorted, 0.9);
	const mean = sorted.reduce((sum, v) => sum + v, 0) / sorted.length;
	const variance =
		sorted.reduce((sum, v) => sum + (v - mean) ** 2, 0) / sorted.length;
	return {
		activeDays: active.length,
		bins,
		median,
		mean,
		p5: percentile(sorted, 0.05),
		p90,
		p95: percentile(sorted, 0.95),
		stdDev: Math.sqrt(variance),
		medianBin: binOf(median),
		meanBin: binOf(mean),
		p90Bin: binOf(p90),
		heaviest,
	};
}
