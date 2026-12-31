// The line shown in place of "Updated ..." once the my-usage process can no longer be reached
// (myusage-gow.87). Pure: a count of failed checks in a row and the time of the first, text out.

/** One failed check is quiet, as a blip is; two in a row are a server that is gone. */
const FAILURES_BEFORE_NOTICE = 2;

const pad = (n: number) => String(n).padStart(2, "0");

/**
 * What the page says once `failures` checks in a row have failed, the first at `firstFailedAt`
 * (epoch ms, shown as local clock time), or null while that is fewer than two.
 */
export function unreachableText(
	failures: number,
	firstFailedAt: number,
): string | null {
	if (failures < FAILURES_BEFORE_NOTICE) return null;
	const first = new Date(firstFailedAt);
	return `Can't reach my-usage since ${pad(first.getHours())}:${pad(first.getMinutes())} - the numbers are from before. Run my-usage again and open the address it prints.`;
}
