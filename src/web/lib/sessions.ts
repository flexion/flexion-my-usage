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
 * The accessible name of each session's open button, by `sessionKey`: "<start>, <source>, <project
 * label>, show session details". The visible text is the start alone, which two sessions of one
 * minute share, so a name that two rows in `sessions` would share gets the first 8 characters of
 * the session's id before "show session details". A name that is already unique carries no id.
 */
export function sessionButtonNames(
	sessions: readonly SessionTotals[],
): Map<string, string> {
	const heads = sessions.map(
		(session) =>
			`${formatStart(session.start)}, ${sourceLabel(session.source)}, ${projectLabel(session.project)}`,
	);
	const uses = new Map<string, number>();
	for (const head of heads) uses.set(head, (uses.get(head) ?? 0) + 1);
	const names = new Map<string, string>();
	sessions.forEach((session, i) => {
		const head = heads[i] as string;
		const id =
			(uses.get(head) as number) > 1
				? `, ${session.sessionId.slice(0, 8)}`
				: "";
		names.set(sessionKey(session), `${head}${id}, show session details`);
	});
	return names;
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
