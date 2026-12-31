// The change check behind live refresh (myusage-gow.28): the newest usage timestamp per source
// and how many databases could not be read (myusage-8z8), and whether two such readings differ. Shared by the server (which builds the reading for the
// version route) and the page (which polls it and refetches the full payload only when it moves).
// The data route carries the same reading, so the page can set its baseline from the first payload.
// Kept free of imports on purpose, like usage-payload.ts: src/web/ type-checks against this file
// under its own DOM-only tsconfig.

/** Where the server serves the change check and the page polls it. */
export const VERSION_PATH = "/api/usage/version";

/** Each source's newest response time, as an ISO timestamp; a source with no usage is absent. */
export type NewestBySource = Record<string, string>;

/**
 * What the page compares to learn whether to refetch. The newest times alone miss a database that
 * fails or reads again while a newer one carries the newest usage: the page's note on unreadable
 * databases would never move, so the counts the data route reports are part of the reading.
 */
export interface UsageVersion {
	newest: NewestBySource;
	/** How many databases could not be read, of `total` discovered. */
	skipped: number;
	total: number;
}

/** The newest response time of each source among `rows`, whatever order they come in. */
export function newestBySource(
	rows: readonly { source: string; timestamp: Date }[],
): NewestBySource {
	const newest = new Map<string, number>();
	for (const { source, timestamp } of rows) {
		const time = timestamp.getTime();
		newest.set(source, Math.max(newest.get(source) ?? time, time));
	}
	// fromEntries defines own properties, so a source named like an Object.prototype member
	// ("constructor") is just a source.
	return Object.fromEntries(
		[...newest].map(([source, time]) => [source, new Date(time).toISOString()]),
	);
}

/**
 * Whether `next` differs from `last`: a source with newer usage, a new one, or one gone, or a
 * different count of unreadable or discovered databases.
 */
export function versionChanged(
	last: UsageVersion,
	next: UsageVersion,
): boolean {
	const sources = Object.keys(last.newest);
	return (
		last.skipped !== next.skipped ||
		last.total !== next.total ||
		sources.length !== Object.keys(next.newest).length ||
		sources.some((source) => last.newest[source] !== next.newest[source])
	);
}
