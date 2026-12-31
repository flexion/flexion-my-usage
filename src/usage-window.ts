// The time-window choice (myusage-gow.2): which stretch of days the KPIs, the Daily Cost chart
// and the model table cover. Shared by the data route (which aggregates for it) and the page
// (which picks it and keeps it in the URL query so a reload lands on the same one). A custom
// date range (myusage-gow.27) is the other kind of choice: two local calendar days, written
// YYYY-MM-DD, the last one included. Kept free of
// imports on purpose, like usage-payload.ts: src/web/ type-checks against this file under its
// own DOM-only tsconfig.

export const WINDOW_IDS = [
	"today",
	"7d",
	"30d",
	"90d",
	"mtd",
	"last-month",
] as const;

/**
 * `today` is the current local calendar day, midnight to now (not the last 24 hours); `7d`/`30d`/`90d`
 * are rolling windows ending today; `mtd` runs from the 1st of this month; `last-month` is the whole
 * previous calendar month, the 1st to its last day, and so ends before today.
 */
export type UsageWindow = (typeof WINDOW_IDS)[number];

/** The window the page showed before there was a choice: the last 30 days. */
export const DEFAULT_WINDOW: UsageWindow = "30d";

/** What the `window` parameter holds for a custom date range, its days in `from` and `to`. */
export const CUSTOM_WINDOW = "custom";

/** A custom range of local calendar days, YYYY-MM-DD, both ends included. */
export interface DateRange {
	from: string;
	to: string;
}

/** What the page can show: a fixed window or a custom date range. */
export type WindowSelection = UsageWindow | DateRange;

/** The longest range, in days counting both ends: a year, leap day included. */
const MAX_RANGE_DAYS = 366;

/** The query parameter carrying the window, on both the page URL and the data route. */
export const WINDOW_PARAM = "window";

export const WINDOW_OPTIONS: { value: UsageWindow; label: string }[] = [
	{ value: "today", label: "Today" },
	{ value: "7d", label: "7 days" },
	{ value: "30d", label: "30 days" },
	{ value: "90d", label: "90 days" },
	{ value: "mtd", label: "Month to date" },
	{ value: "last-month", label: "Last month" },
];

/**
 * A window from an untrusted string (a URL anyone can edit, or a request from any page that can
 * reach the loopback port). Anything that isn't exactly one of the window ids is the default:
 * a bad link shows the usual view rather than an error.
 */
export function parseWindow(value: string | null | undefined): UsageWindow {
	return WINDOW_IDS.find((id) => id === value) ?? DEFAULT_WINDOW;
}

/** How many local calendar days the window covers: ending today, or for `last-month` the previous month's. */
export function windowDayCount(window: UsageWindow, now: Date): number {
	switch (window) {
		case "today":
			return 1;
		case "7d":
			return 7;
		case "30d":
			return 30;
		case "90d":
			return 90;
		case "mtd":
			return now.getDate();
		case "last-month":
			// Day 0 of this month is the last day of the previous one, however long either is.
			return new Date(now.getFullYear(), now.getMonth(), 0).getDate();
	}
}

/**
 * The last day of the window just before one of `dayCount` days ending `now`: the same number of
 * days, ending the day before this window starts. Counted in local calendar days (the fields,
 * not milliseconds), so a daylight-saving change never moves it; noon, so it is never a time
 * that doesn't exist on the day.
 */
export function previousWindowEnd(now: Date, dayCount: number): Date {
	return new Date(
		now.getFullYear(),
		now.getMonth(),
		now.getDate() - dayCount,
		12,
	);
}

/**
 * Whether the previous period is only as much of its day as Today has had of this one: true for
 * Today alone. Every other window and every custom range, a one-day range included, is a whole
 * number of finished days and is compared with whole days.
 */
export function comparesToSameTime(selection: WindowSelection): boolean {
	return selection === "today";
}

/**
 * The moment the previous period stops, for the aggregation: for Today, the same local clock
 * time on the day before `now`, so a morning is not set against a whole day (myusage-gow.83);
 * nothing for any other selection, whose previous period is whole days. Worked out from local
 * calendar fields, not by taking 24 hours off, so a 23- or 25-hour day around a daylight-saving
 * change cannot move it.
 */
export function previousPeriodStop(
	selection: WindowSelection,
	now: Date,
): Date | undefined {
	if (!comparesToSameTime(selection)) return undefined;
	return new Date(
		now.getFullYear(),
		now.getMonth(),
		now.getDate() - 1,
		now.getHours(),
		now.getMinutes(),
		now.getSeconds(),
		now.getMilliseconds(),
	);
}

const LABELS: Record<UsageWindow, string> = {
	today: "Today",
	"7d": "Last 7 days",
	"30d": "Last 30 days",
	"90d": "Last 90 days",
	mtd: "Month to date",
	"last-month": "Last month",
};

/** The window's name as the KPI tiles' sub-lines say it. */
export function windowLabel(window: UsageWindow): string {
	return LABELS[window];
}

const DAY_PATTERN = /^\d{4}-\d{2}-\d{2}$/;
const MS_PER_DAY = 24 * 60 * 60 * 1000;

/** A YYYY-MM-DD day as a UTC timestamp, so counting days never meets a daylight-saving change. */
function dayStamp(day: string): number {
	return Date.UTC(
		Number(day.slice(0, 4)),
		Number(day.slice(5, 7)) - 1,
		Number(day.slice(8, 10)),
	);
}

/** Whether `value` is a real day written YYYY-MM-DD (not 2026-02-30, not 2026-3-1). */
export function isDay(value: string | null | undefined): value is string {
	return (
		typeof value === "string" &&
		DAY_PATTERN.test(value) &&
		new Date(dayStamp(value)).toISOString().slice(0, 10) === value
	);
}

/** A local date's calendar day as YYYY-MM-DD, whatever day it is in UTC. */
function dayOf(year: number, month: number, date: number): string {
	// Date normalises an overflowing month or date (day 0 is the previous month's last day).
	const d = new Date(year, month, date);
	const pad = (n: number) => String(n).padStart(2, "0");
	return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
}

/**
 * The first and last local day a fixed window covers at `now`, as a custom range's fields take
 * them (myusage-gow.86): Custom opens on the days of the window that was on show.
 */
export function windowDays(window: UsageWindow, now: Date): DateRange {
	const year = now.getFullYear();
	const month = now.getMonth();
	const date = now.getDate();
	if (window === "last-month") {
		return { from: dayOf(year, month - 1, 1), to: dayOf(year, month, 0) };
	}
	return {
		from: dayOf(year, month, date - windowDayCount(window, now) + 1),
		to: dayOf(year, month, date),
	};
}

/**
 * What the two date fields' own pickers are told: neither goes past today's local day (`max`),
 * and the end goes no earlier than a start that is a real day (`endMin`). Hints for the picker
 * only; checkRange stays the rule.
 */
export function pickerLimits(
	from: string,
	now: Date,
): { max: string; endMin: string | undefined } {
	return {
		max: dayOf(now.getFullYear(), now.getMonth(), now.getDate()),
		endMin: isDay(from) ? from : undefined,
	};
}

export type RangeCheck =
	| { ok: true; range: DateRange; dayCount: number }
	| { ok: false; message: string };

/**
 * A custom range from untrusted text (a URL anyone can edit, a request from any page that can
 * reach the loopback port, or the page's own fields): both ends real days, the end not before
 * the start and not after today (by `now`'s local calendar day), at most MAX_RANGE_DAYS long.
 * A refusal says which end is wrong and why, for the person who typed it.
 */
export function checkRange(
	from: string | null | undefined,
	to: string | null | undefined,
	now: Date,
): RangeCheck {
	if (!isDay(from)) {
		return {
			ok: false,
			message: "The start date must be a real day, written YYYY-MM-DD.",
		};
	}
	if (!isDay(to)) {
		return {
			ok: false,
			message: "The end date must be a real day, written YYYY-MM-DD.",
		};
	}
	const first = dayStamp(from);
	const last = dayStamp(to);
	if (last < first) {
		return { ok: false, message: "The end date is before the start date." };
	}
	const today = Date.UTC(now.getFullYear(), now.getMonth(), now.getDate());
	if (last > today) {
		return {
			ok: false,
			message: "The end date is in the future: pick today or earlier.",
		};
	}
	const dayCount = (last - first) / MS_PER_DAY + 1;
	if (dayCount > MAX_RANGE_DAYS) {
		return {
			ok: false,
			message: "A range can cover at most a year (366 days).",
		};
	}
	return { ok: true, range: { from, to }, dayCount };
}

/**
 * How many days a selection covers and the moment they end at, for the aggregation: a fixed
 * window ends now, except Last month, which ends at noon on the previous month's last day; a
 * range ends at noon on its last day (noon, like previousWindowEnd, is never
 * a time that doesn't exist on the day). The range must already have passed checkRange.
 */
export function windowSpan(
	selection: WindowSelection,
	now: Date,
): { dayCount: number; end: Date } {
	if (selection === "last-month") {
		// Noon on day 0 of this month: the previous month's last day, whatever day it is now.
		return {
			dayCount: windowDayCount(selection, now),
			end: new Date(now.getFullYear(), now.getMonth(), 0, 12),
		};
	}
	if (typeof selection === "string") {
		return { dayCount: windowDayCount(selection, now), end: now };
	}
	const { from, to } = selection;
	return {
		dayCount: (dayStamp(to) - dayStamp(from)) / MS_PER_DAY + 1,
		end: new Date(
			Number(to.slice(0, 4)),
			Number(to.slice(5, 7)) - 1,
			Number(to.slice(8, 10)),
			12,
		),
	};
}

export type SelectionRead =
	| { ok: true; selection: WindowSelection }
	| { ok: false; from: string; to: string; message: string };

/**
 * The selection named by a query string (`location.search` or a request's query). `from` and
 * `to` count only when the window is `custom`; a bad range is reported with what was typed, so
 * the page can show it beside its fields. Any other window is read as parseWindow reads it.
 */
export function selectionFromSearch(search: string, now: Date): SelectionRead {
	const params = new URLSearchParams(search);
	const window = params.get(WINDOW_PARAM);
	if (window !== CUSTOM_WINDOW) {
		return { ok: true, selection: parseWindow(window) };
	}
	const from = params.get("from");
	const to = params.get("to");
	const checked = checkRange(from, to, now);
	return checked.ok
		? { ok: true, selection: checked.range }
		: { ok: false, from: from ?? "", to: to ?? "", message: checked.message };
}

/**
 * `search` with the window set, other parameters kept, and any custom range dropped. The default
 * window drops the parameter: a URL with no choice in it already means the default, so the bare
 * address stays bare.
 */
export function windowSearch(search: string, window: UsageWindow): string {
	const params = new URLSearchParams(search);
	params.delete("from");
	params.delete("to");
	if (window === DEFAULT_WINDOW) params.delete(WINDOW_PARAM);
	else params.set(WINDOW_PARAM, window);
	const next = params.toString();
	return next === "" ? "" : `?${next}`;
}

/** `search` with a custom range set, other parameters kept. */
export function rangeSearch(search: string, range: DateRange): string {
	const params = new URLSearchParams(search);
	params.set(WINDOW_PARAM, CUSTOM_WINDOW);
	params.set("from", range.from);
	params.set("to", range.to);
	return `?${params.toString()}`;
}

/** A selection's name as the sections' sub-lines say it: a fixed window's, or the range's two days. */
export function selectionLabel(selection: WindowSelection): string {
	return typeof selection === "string"
		? windowLabel(selection)
		: `${selection.from} to ${selection.to}`;
}
