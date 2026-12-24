// The change check behind live refresh (myusage-gow.28): the newest usage timestamp per source,
// and whether two such readings differ. Shared by the server (which builds the reading for the
// version route) and the page (which polls it and refetches the full payload only when it moves).
// Kept free of imports on purpose, like usage-payload.ts: src/web/ type-checks against this file
// under its own DOM-only tsconfig.

/** Where the server serves the change check and the page polls it. */
export const VERSION_PATH = "/api/usage/version";

/** Each source's newest response time, as an ISO timestamp; a source with no usage is absent. */
export type UsageVersion = Record<string, string>;

/** The newest response time of each source among `rows`, whatever order they come in. */
export function newestBySource(
	rows: readonly { source: string; timestamp: Date }[],
): UsageVersion {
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

/** Whether `next` differs from `last`: a source with newer usage, a new one, or one gone. */
export function versionChanged(
	last: UsageVersion,
	next: UsageVersion,
): boolean {
	const sources = Object.keys(last);
	return (
		sources.length !== Object.keys(next).length ||
		sources.some((source) => last[source] !== next[source])
	);
}
