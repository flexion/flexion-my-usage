// Test support for the Response latency ordering (myusage-gow.54): the one set of models the lib
// and the section tests both sort, so the two cannot drift apart.
import {
	CACHE_BEHAVIORS,
	type CacheBehavior,
	type CacheLatency,
	type ModelLatency,
} from "../../usage-payload.js";

export const latencyModel = (
	name: string,
	over: Partial<ModelLatency>,
): ModelLatency => ({
	provider: "p",
	model: name,
	responses: 1,
	p50: 1,
	p95: 1,
	p99: 1,
	...over,
});

/**
 * In the order the data route sends them, most timed responses first. Every column ranks them
 * differently: bravo and charlie tie on responses, delta and charlie on p95, bravo and alpha on
 * p50. The model with the fewest responses, alpha, has the highest p95. The ties are no A to Z
 * by id: delta comes before charlie and bravo before alpha, though charlie and alpha sort first.
 */
export const SORTABLE_MODELS: ModelLatency[] = [
	latencyModel("delta", { responses: 100, p50: 500, p95: 1_000, p99: 1_500 }),
	latencyModel("bravo", { responses: 50, p50: 200, p95: 5_000, p99: 10_000 }),
	latencyModel("charlie", { responses: 50, p50: 900, p95: 1_000, p99: 2_000 }),
	latencyModel("alpha", { responses: 10, p50: 200, p95: 9_000, p99: 9_500 }),
];

// What the table shows is the label, not the key: A to Z by label puts them charlie, bravo,
// alpha, delta, which is no order the keys or the figures give.
export const LABELS: Record<string, string> = {
	"p/delta": "Zulu",
	"p/bravo": "Bravo",
	"p/charlie": "able",
	"p/alpha": "Delta",
};

/** The page's labeler for SORTABLE_MODELS. */
export const sortableLabel = (key: string): string => LABELS[key] as string;

/**
 * The four cache behaviour entries of a payload (myusage-gow.50), in the order the server sends
 * them. A behaviour left out has no timed response: 0 responses, 0 for each percentile.
 */
export const cacheLatency = (
	given: Partial<Record<CacheBehavior, Omit<CacheLatency, "behavior">>> = {},
): CacheLatency[] =>
	CACHE_BEHAVIORS.map((behavior) => ({
		behavior,
		responses: 0,
		p50: 0,
		p95: 0,
		p99: 0,
		...given[behavior],
	}));
