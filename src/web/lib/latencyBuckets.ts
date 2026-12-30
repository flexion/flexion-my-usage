// The Response time distribution chart's text (myusage-gow.49): the bucket labels, the chart's
// one-sentence summary and its data table. The counts come from the server, which buckets each
// timed response by LATENCY_BUCKET_BOUNDS_MS; this only says what they show.
import { LATENCY_BUCKET_BOUNDS_MS } from "../../usage-payload";
import type { TextTable } from "./chartSummary";
import { formatInt, formatPercent } from "./formatters";

const seconds = (ms: number) => `${ms / 1_000} s`;

/** "Under 2 s", "2 to 5 s", ... "80 s and over", one for each bucket, shortest first. */
export const LATENCY_BUCKET_LABELS = [
	`Under ${seconds(LATENCY_BUCKET_BOUNDS_MS[0] as number)}`,
	...LATENCY_BUCKET_BOUNDS_MS.slice(1).map(
		(upper, i) =>
			`${(LATENCY_BUCKET_BOUNDS_MS[i] as number) / 1_000} to ${seconds(upper)}`,
	),
	`${seconds(LATENCY_BUCKET_BOUNDS_MS[LATENCY_BUCKET_BOUNDS_MS.length - 1] as number)} and over`,
];

/** The chart's title. */
export const LATENCY_BUCKET_TITLE = "Response time distribution";

const total = (counts: number[]) => counts.reduce((a, b) => a + b, 0);

/** A bucket label in mid-sentence: "Under 2 s" reads "under 2 s", "80 s and over" is unchanged. */
const inSentence = (label: string) =>
	label.charAt(0).toLowerCase() + label.slice(1);

/**
 * The chart in a sentence: how many timed responses it counts and the fullest bucket (the
 * earliest of equally full ones). `counts` always has a timed response: the chart isn't drawn
 * otherwise.
 */
export function latencyBucketSummary(counts: number[]): string {
	const timed = total(counts);
	let fullest = 0;
	counts.forEach((count, i) => {
		if (count > (counts[fullest] as number)) fullest = i;
	});
	const most = counts[fullest] as number;
	return `${LATENCY_BUCKET_TITLE}: ${formatInt(timed)} timed ${timed === 1 ? "response" : "responses"}, most in ${inSentence(LATENCY_BUCKET_LABELS[fullest] as string)} with ${formatInt(most)} (${formatPercent(most / timed)}). The data table below has every bucket.`;
}

/** Each bucket's count and its share of the timed responses, zero buckets included. */
export function latencyBucketTable(counts: number[]): TextTable {
	const timed = total(counts);
	return {
		head: ["Response time", "Responses", "Share"],
		rows: counts.map((count, i) => [
			LATENCY_BUCKET_LABELS[i] as string,
			formatInt(count),
			formatPercent(count / timed),
		]),
	};
}
