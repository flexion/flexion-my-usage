// What the Sessions section needs beyond the payload's own figures: a session's identity, its
// start as the reader's local time, and its models keyed like every other model on the page.
// Plain data in, plain data out, like the other lib modules.
import type { SessionTotals } from "../../usage-payload";
import { type ModelRow, modelKey } from "./modelStacks";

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

/** The session's models as table rows, in the payload's order (costliest first). */
export function sessionModelRows(session: SessionTotals): ModelRow[] {
	return session.models.map((totals) => ({ ...totals, key: modelKey(totals) }));
}
