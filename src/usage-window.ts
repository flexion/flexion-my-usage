// The time-window choice (myusage-gow.2): which stretch of days the KPIs, the Daily Cost chart
// and the model table cover. Shared by the data route (which aggregates for it) and the page
// (which picks it and keeps it in the URL query so a reload lands on the same one). Kept free of
// imports on purpose, like usage-payload.ts: src/web/ type-checks against this file under its
// own DOM-only tsconfig.

export const WINDOW_IDS = ["7d", "30d", "90d", "mtd"] as const;

/** `7d`/`30d`/`90d` are rolling windows ending today; `mtd` runs from the 1st of this month. */
export type UsageWindow = (typeof WINDOW_IDS)[number];

/** The window the page showed before there was a choice: the last 30 days. */
export const DEFAULT_WINDOW: UsageWindow = "30d";

/** The query parameter carrying the window, on both the page URL and the data route. */
export const WINDOW_PARAM = "window";

export const WINDOW_OPTIONS: { value: UsageWindow; label: string }[] = [
	{ value: "7d", label: "7 days" },
	{ value: "30d", label: "30 days" },
	{ value: "90d", label: "90 days" },
	{ value: "mtd", label: "Month to date" },
];

/**
 * A window from an untrusted string (a URL anyone can edit, or a request from any page that can
 * reach the loopback port). Anything that isn't exactly one of the four ids is the default:
 * a bad link shows the usual view rather than an error.
 */
export function parseWindow(value: string | null | undefined): UsageWindow {
	return WINDOW_IDS.find((id) => id === value) ?? DEFAULT_WINDOW;
}

/** How many local calendar days, ending today, the window covers. */
export function windowDayCount(window: UsageWindow, now: Date): number {
	switch (window) {
		case "7d":
			return 7;
		case "30d":
			return 30;
		case "90d":
			return 90;
		case "mtd":
			return now.getDate();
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

const LABELS: Record<UsageWindow, string> = {
	"7d": "Last 7 days",
	"30d": "Last 30 days",
	"90d": "Last 90 days",
	mtd: "Month to date",
};

/** The window's name as the KPI tiles' sub-lines say it. */
export function windowLabel(window: UsageWindow): string {
	return LABELS[window];
}

/** The window named by a query string (`location.search` or a request's query), else the default. */
export function windowFromSearch(search: string): UsageWindow {
	return parseWindow(new URLSearchParams(search).get(WINDOW_PARAM));
}

/**
 * `search` with the window set, other parameters kept. The default window drops the parameter:
 * a URL with no choice in it already means the default, so the bare address stays bare.
 */
export function windowSearch(search: string, window: UsageWindow): string {
	const params = new URLSearchParams(search);
	if (window === DEFAULT_WINDOW) params.delete(WINDOW_PARAM);
	else params.set(WINDOW_PARAM, window);
	const next = params.toString();
	return next === "" ? "" : `?${next}`;
}
