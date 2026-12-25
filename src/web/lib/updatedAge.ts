// The "updated ..." line's wording (myusage-gow.28): how long ago the page last took in usage,
// as a person would say it. Pure: milliseconds in, text out.

const MINUTE = 60_000;
const HOUR = 60 * MINUTE;
const DAY = 24 * HOUR;

const ago = (count: number, unit: string) =>
	`Updated ${count} ${unit}${count === 1 ? "" : "s"} ago`;

/** "Updated just now", "Updated 3 minutes ago", ... for `elapsedMs` since the last update. */
export function updatedText(elapsedMs: number): string {
	if (elapsedMs < MINUTE) return "Updated just now";
	if (elapsedMs < HOUR) return ago(Math.floor(elapsedMs / MINUTE), "minute");
	if (elapsedMs < DAY) return ago(Math.floor(elapsedMs / HOUR), "hour");
	return ago(Math.floor(elapsedMs / DAY), "day");
}
