import { describe, expect, it } from "vitest";
import {
	LATENCY_BUCKET_LABELS,
	latencyBucketSummary,
	latencyBucketTable,
} from "./latencyBuckets";

describe("LATENCY_BUCKET_LABELS", () => {
	it("names the seven buckets, slowest last", () => {
		expect(LATENCY_BUCKET_LABELS).toEqual([
			"Under 2 s",
			"2 to 5 s",
			"5 to 10 s",
			"10 to 20 s",
			"20 to 40 s",
			"40 to 80 s",
			"80 s and over",
		]);
	});
});

describe("latencyBucketTable", () => {
	it("has a row per bucket, in order, with its count and its share of the timed responses", () => {
		expect(latencyBucketTable([1, 2, 1, 0, 0, 1, 1])).toEqual({
			head: ["Response time", "Responses", "Share"],
			rows: [
				["Under 2 s", "1", "16.7%"],
				["2 to 5 s", "2", "33.3%"],
				["5 to 10 s", "1", "16.7%"],
				["10 to 20 s", "0", "0.0%"],
				["20 to 40 s", "0", "0.0%"],
				["40 to 80 s", "1", "16.7%"],
				["80 s and over", "1", "16.7%"],
			],
		});
	});

	it("groups thousands in a count", () => {
		expect(latencyBucketTable([1_234, 0, 0, 0, 0, 0, 0]).rows[0]).toEqual([
			"Under 2 s",
			"1,234",
			"100.0%",
		]);
	});
});

describe("latencyBucketSummary", () => {
	it("says how many timed responses there are and which bucket holds the most", () => {
		expect(latencyBucketSummary([1, 2, 1, 0, 0, 1, 1])).toBe(
			"Response time distribution: 6 timed responses, most in 2 to 5 s with 2 (33.3%). The data table below has every bucket.",
		);
	});

	it("reads naturally mid-sentence when the first bucket is the fullest", () => {
		expect(latencyBucketSummary([5, 3, 0, 0, 0, 0, 0])).toBe(
			"Response time distribution: 8 timed responses, most in under 2 s with 5 (62.5%). The data table below has every bucket.",
		);
	});

	it("names the earliest of two equally full buckets when the first is one of them", () => {
		expect(latencyBucketSummary([2, 2, 0, 0, 0, 0, 0])).toContain(
			"most in under 2 s with 2 (50.0%)",
		);
	});

	it("groups thousands in the timed responses, the fullest bucket's count", () => {
		expect(latencyBucketSummary([0, 1_200, 300, 0, 0, 0, 0])).toBe(
			"Response time distribution: 1,500 timed responses, most in 2 to 5 s with 1,200 (80.0%). The data table below has every bucket.",
		);
	});

	it("names the earliest of equally full buckets", () => {
		expect(latencyBucketSummary([0, 0, 3, 0, 3, 0, 0])).toContain(
			"most in 5 to 10 s with 3 (50.0%)",
		);
	});

	it("says one timed response in the singular", () => {
		expect(latencyBucketSummary([0, 0, 0, 0, 0, 0, 1])).toContain(
			"1 timed response, most in 80 s and over with 1 (100.0%)",
		);
	});
});
