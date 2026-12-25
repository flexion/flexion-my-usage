// Shared by the server (response latency) and the page (the cost distribution): plain math, no I/O.

/**
 * The `p` quantile (0-1) of an ascending, non-empty list, interpolating linearly between the two
 * nearest ranks. Interpolating means p90 of ten days sits between the ninth and tenth heaviest
 * rather than snapping to one of them.
 */
export function percentile(sorted: ArrayLike<number>, p: number): number {
	const rank = p * (sorted.length - 1);
	const low = Math.floor(rank);
	const high = Math.ceil(rank);
	const lower = sorted[low] as number;
	const upper = sorted[high] as number;
	return lower + (upper - lower) * (rank - low);
}
