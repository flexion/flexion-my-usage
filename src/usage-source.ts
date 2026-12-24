// The source choice (myusage-gow.24): which usage source - opencode, Claude Code, Codex - the page
// shows, or all of them. Shared by the data route (which filters the rows for it) and the page
// (which picks it and keeps it in the URL query beside the window, see usage-window.ts). Kept free
// of imports on purpose, like usage-payload.ts: src/web/ type-checks against this file under its
// own DOM-only tsconfig.

/** The query parameter carrying the source, on both the page URL and the data route. */
export const SOURCE_PARAM = "source";

/** The longest source name taken from a URL; the readers' own names are far shorter. */
const MAX_SOURCE_LENGTH = 64;

/** The sources this page has a name and a place for, in the order it lists them. */
const KNOWN: readonly { id: string; label: string }[] = [
	{ id: "opencode", label: "opencode" },
	{ id: "claude", label: "Claude Code" },
	{ id: "codex", label: "Codex" },
];

/**
 * `names` in the page's order: the known sources first, as listed above, then any other
 * alphabetically. A new list; the argument is left alone.
 */
export function sortSources(names: readonly string[]): string[] {
	const rank = (name: string) => {
		const at = KNOWN.findIndex((known) => known.id === name);
		return at === -1 ? KNOWN.length : at;
	};
	return [...names].sort((a, b) => rank(a) - rank(b) || a.localeCompare(b));
}

/** A source's name as people say it ("Claude Code"); one this page doesn't know shows as is. */
export function sourceLabel(name: string): string {
	return KNOWN.find((known) => known.id === name)?.label ?? name;
}

/**
 * The source named by a query string (`location.search` or a request's query), or null for all of
 * them. The value is untrusted text: it is only ever compared with the sources present, never
 * used to reach anything, and one too long to be a name is read as none.
 */
export function sourceFromSearch(search: string): string | null {
	const value = new URLSearchParams(search).get(SOURCE_PARAM)?.trim();
	if (value === undefined || value === "" || value.length > MAX_SOURCE_LENGTH) {
		return null;
	}
	return value;
}

/**
 * `search` with the source set, other parameters kept. All sources (null) drops the parameter:
 * a URL with no choice in it already means all, so the bare address stays bare.
 */
export function sourceSearch(search: string, source: string | null): string {
	const params = new URLSearchParams(search);
	if (source === null) params.delete(SOURCE_PARAM);
	else params.set(SOURCE_PARAM, source);
	const next = params.toString();
	return next === "" ? "" : `?${next}`;
}

/** Each source with a row in `rows`, once, in the page's order. */
export function sourcesIn(rows: readonly { source: string }[]): string[] {
	return sortSources([...new Set(rows.map((row) => row.source))]);
}

/**
 * The rows of one source. All of them for null, and also for a source that isn't one of `known`:
 * a stale or edited link shows everything rather than an empty page.
 */
export function onlySource<T extends { source: string }>(
	rows: T[],
	known: readonly string[],
	source: string | null,
): T[] {
	if (source === null || !known.includes(source)) return rows;
	return rows.filter((row) => row.source === source);
}
