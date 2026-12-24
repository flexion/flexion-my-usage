// The source choice (myusage-gow.24): which usage source - opencode, Claude Code, Codex - the page
// shows, or all of them. Shared by the data route (which filters the rows for it) and the page
// (which picks it and keeps it in the URL query beside the window, see usage-window.ts). Kept free
// of imports on purpose, like usage-payload.ts: src/web/ type-checks against this file under its
// own DOM-only tsconfig.

/** The query parameter carrying the source, on both the page URL and the data route. */
export const SOURCE_PARAM = "source";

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
 * The longest source name read from a URL. The page's first load has no list of sources to check
 * a `?source=` against, so it sends whatever the URL holds to the data route; a value of tens of
 * kilobytes would overrun the server's header size limit (HTTP 431) and leave the page with an
 * error instead of "an unknown source is All". Real names are short ("opencode", "claude"), so
 * anything longer than this is no name at all and reads as none. The one place this is bounded,
 * for the page and the data route alike.
 */
export const MAX_SOURCE_LENGTH = 64;

/**
 * The source named by a query string (`location.search` or a request's query), or null for all of
 * them (also for a value longer than MAX_SOURCE_LENGTH). The value is untrusted text: it is only
 * ever compared with the sources present, never used to reach anything.
 */
export function sourceFromSearch(search: string): string | null {
	const value = new URLSearchParams(search).get(SOURCE_PARAM)?.trim();
	return value === undefined || value === "" || value.length > MAX_SOURCE_LENGTH
		? null
		: value;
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
