// What the Sessions section needs beyond the payload's own figures: a session's identity, its
// start as the reader's local time, and its models keyed like every other model on the page.
// Plain data in, plain data out, like the other lib modules.
import type { SessionTotals } from "../../usage-payload";
import { sourceLabel } from "../../usage-source";
import { type ModelRow, modelKey } from "./modelStacks";
import { projectLabel } from "./projects";
import { nextSort, sortedBy, sortParam, type TableSort } from "./tableSort";

/** A session's key: one source's session id (two sources may reuse an id). */
export function sessionKey(session: SessionTotals): string {
	return `${session.source}\u0000${session.sessionId}`;
}

/**
 * A start time as local "YYYY-MM-DD HH:MM". Built from the local getters, so no locale data is
 * involved and it reads the same on any Node build.
 */
export function formatStart(iso: string): string {
	const start = new Date(iso);
	const pad = (n: number) => String(n).padStart(2, "0");
	return `${start.getFullYear()}-${pad(start.getMonth() + 1)}-${pad(start.getDate())} ${pad(start.getHours())}:${pad(start.getMinutes())}`;
}

/**
 * How long a session ran, from its length in milliseconds: "under a minute", "27 min" or, from one
 * hour up, "2 h 27 min" (hours keep counting past a day; the minutes stay even at zero). Whole
 * minutes: the seconds are dropped, not rounded.
 */
export function formatLength(ms: number): string {
	const minutes = Math.floor(ms / 60_000);
	if (minutes < 1) return "under a minute";
	if (minutes < 60) return `${minutes} min`;
	return `${Math.floor(minutes / 60)} h ${minutes % 60} min`;
}

/**
 * A session's start to its end as "YYYY-MM-DD HH:MM to HH:MM (2 h 27 min)", in local time. The end
 * carries its date when its local day is not the start's. The length comes from the two instants,
 * not from the minutes shown, so 09:05:50 to 09:06:10 reads "under a minute".
 */
export function formatSpan(start: string, end: string): string {
	const from = formatStart(start);
	const to = formatStart(end);
	const sameDay = from.slice(0, 10) === to.slice(0, 10);
	const length = formatLength(Date.parse(end) - Date.parse(start));
	return `${from} to ${sameDay ? to.slice(11) : to} (${length})`;
}

/**
 * The accessible name of each session's open button, by `sessionKey`: "<start>, <source>, <project
 * label>, show session details". The visible text is the start alone, which two sessions of one
 * minute share, so rows whose name would otherwise be shared get a short form of the session id
 * before "show session details": the shortest prefix, of at least 8 characters, that parts every
 * row of the group (ids that start alike, as time-ordered ones do, need more). A name that is
 * already unique carries no id.
 */
export function sessionButtonNames(
	sessions: readonly SessionTotals[],
): Map<string, string> {
	const heads = sessions.map(
		(session) =>
			`${formatStart(session.start)}, ${sourceLabel(session.source)}, ${projectLabel(session.project)}`,
	);
	const groups = new Map<string, SessionTotals[]>();
	sessions.forEach((session, i) => {
		const head = heads[i] as string;
		groups.set(head, [...(groups.get(head) ?? []), session]);
	});
	const names = new Map<string, string>();
	sessions.forEach((session, i) => {
		const head = heads[i] as string;
		const group = groups.get(head) as SessionTotals[];
		const id =
			group.length > 1
				? `, ${session.sessionId.slice(0, idPrefixLength(group))}`
				: "";
		names.set(sessionKey(session), `${head}${id}, show session details`);
	});
	return names;
}

/**
 * How many characters of each id tell a group of sessions apart: 8, or more only as far as the
 * ids need. Ids that are equal never part, so the count runs to the longest id and shows it whole.
 */
function idPrefixLength(group: readonly SessionTotals[]): number {
	const longest = Math.max(...group.map((one) => one.sessionId.length));
	let length = 8;
	while (
		length < longest &&
		new Set(group.map((one) => one.sessionId.slice(0, length))).size <
			group.length
	) {
		length++;
	}
	return length;
}

/** The session's models as table rows, in the payload's order (costliest first). */
export function sessionModelRows(session: SessionTotals): ModelRow[] {
	return session.models.map((totals) => ({ ...totals, key: modelKey(totals) }));
}

/** A column of the Sessions table that can be sorted; Models is a list, so it cannot. */
export const SESSION_SORT_KEYS = [
	"start",
	"source",
	"project",
	"responses",
	"tokens",
	"notionalCost",
] as const;

export type SessionSortKey = (typeof SESSION_SORT_KEYS)[number];

export type SessionSort = TableSort<SessionSortKey>;

/** The table's sort in the address: `sessions=<column>.<asc|desc>`. */
export const SESSION_SORT_PARAM = sortParam("sessions", SESSION_SORT_KEYS);

/** The sort a press of a header gives: Start newest first, Source and Project A to Z, figures largest first. */
export function nextSessionSort(
	current: SessionSort | null,
	key: SessionSortKey,
): SessionSort {
	return nextSort(
		current,
		key,
		key === "source" || key === "project" ? "asc" : "desc",
	);
}

/**
 * The sessions, which come costliest first, in the order `sort` gives. Source and Project sort by
 * the name the table shows. A tie keeps the costliest-first order, whichever way the column runs.
 */
export function sortSessions(
	sessions: readonly SessionTotals[],
	sort: SessionSort | null,
): SessionTotals[] {
	return sortedBy(sessions, sort, {
		start: (session) => Date.parse(session.start),
		source: (session) => sourceLabel(session.source),
		project: (session) => projectLabel(session.project),
		responses: (session) => session.responses,
		tokens: (session) => session.tokens,
		notionalCost: (session) => session.notionalCost,
	});
}
