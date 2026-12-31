// How far back each source's usage reaches (myusage-gow.72). A source read from per-session files
// (Claude Code, Codex) can only show what those files still hold: an agent that deletes old ones
// (Claude Code's cleanupPeriodDays does) takes the earlier days with them, and a window that
// reaches back past them is incomplete. The server works out, per source, the local day of its
// oldest file (`oldestDays`); the page compares that with where the window on show, and the one it
// is compared with, start (`coverageNote`, `startsBeforeCoverage`). Imports only from other
// import-free modules, like usage-payload.ts: src/web/ type-checks against this file under its
// own DOM-only tsconfig.

import type { DayBucket } from "./usage-payload.js";
import { sortSources, sourceLabel } from "./usage-source.js";

/** The source whose history is one database, not a file per session: it is named by response, not file. */
const DATABASE_SOURCE = "opencode";

/** The local calendar day of `date` as YYYY-MM-DD. */
export function localDay(date: Date): string {
	const pad = (n: number) => String(n).padStart(2, "0");
	return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}`;
}

/**
 * The local day of the earliest of each source's times: its files' last-modified times, or for a
 * source with one database, its responses'. A source with no time is absent.
 */
export function oldestDays(
	times: readonly { source: string; at: Date }[],
): Record<string, string> {
	const earliest = new Map<string, number>();
	for (const { source, at } of times) {
		const time = at.getTime();
		earliest.set(source, Math.min(earliest.get(source) ?? time, time));
	}
	// fromEntries defines own properties, so a source named like an Object.prototype member
	// ("constructor") is just a source.
	return Object.fromEntries(
		[...earliest].map(([source, time]) => [source, localDay(new Date(time))]),
	);
}

/** `day` (YYYY-MM-DD) moved `count` calendar days earlier, never off by an hour across a clock change. */
function daysBefore(day: string, count: number): string {
	const at = Date.UTC(
		Number(day.slice(0, 4)),
		Number(day.slice(5, 7)) - 1,
		Number(day.slice(8, 10)) - count,
	);
	return new Date(at).toISOString().slice(0, 10);
}

/**
 * Every source with a response in `days`, in the page's order. A day whose `bySource` is missing
 * (a payload of an unexpected shape) shows none, so the Overview card is not lost to a fault the
 * Daily Cost card already reports.
 */
function shownSources(days: readonly DayBucket[]): string[] {
	const shown = new Set<string>();
	for (const day of days)
		for (const source of Object.keys(day.bySource ?? {})) shown.add(source);
	return sortSources([...shown]);
}

/** The oldest day of `source`, or undefined when the payload has none (an own property only). */
function oldestOf(
	oldest: Readonly<Record<string, string>>,
	source: string,
): string | undefined {
	return Object.hasOwn(oldest, source) ? oldest[source] : undefined;
}

/** One source's sentence on how far back it goes. */
function reachSentence(source: string, oldest: string): string {
	return source === DATABASE_SOURCE
		? `${sourceLabel(source)}'s database on this machine goes back to ${oldest}.`
		: `${sourceLabel(source)} session files on this machine go back to ${oldest}.`;
}

/**
 * The note under the tiles, or null when there is nothing to say: for each source with usage in
 * `days`, the day its files go back to when the window, or the previous one it is compared with (the
 * same number of days, ending the day before the window starts), starts before it. A source the
 * payload gives no oldest day for has no file to name.
 */
export function coverageNote(
	oldest: Readonly<Record<string, string>>,
	days: readonly DayBucket[],
): string | null {
	const first = days[0]?.day;
	if (first === undefined) return null;
	const comparisonStart = daysBefore(first, days.length);
	const cut = shownSources(days).filter((source) => {
		const day = oldestOf(oldest, source);
		return day !== undefined && comparisonStart < day;
	});
	if (cut.length === 0) return null;
	const several = cut.length > 1;
	return (
		`${cut.map((source) => reachSentence(source, oldestOf(oldest, source) as string)).join(" ")} ` +
		`Earlier days can be missing ${several ? "their" : "its"} usage, so totals and ` +
		`comparisons that reach past ${several ? "them" : "it"} are incomplete.`
	);
}

/**
 * Whether the window's own first day is before the oldest day of a source with usage in it: the
 * window then lacks some of that source's early days, which a month-to-date projection cannot
 * stand on.
 */
export function startsBeforeCoverage(
	oldest: Readonly<Record<string, string>>,
	days: readonly DayBucket[],
): boolean {
	const first = days[0]?.day;
	if (first === undefined) return false;
	return shownSources(days).some((source) => {
		const day = oldestOf(oldest, source);
		return day !== undefined && first < day;
	});
}
