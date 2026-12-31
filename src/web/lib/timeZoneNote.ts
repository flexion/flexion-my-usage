/**
 * The offset from UTC that `zone` has at `at`, written as Intl writes it ("GMT+01:00", "GMT" at
 * zero). Daylight saving is in it, so it is a fact about that moment, not about the zone's name.
 * Undefined when this browser's Intl does not know the zone (a name newer than the browser, or
 * one that is no zone at all): Intl throws a RangeError for it.
 */
function offsetAt(zone: string, at: Date): string | undefined {
	try {
		return new Intl.DateTimeFormat("en-US", {
			timeZone: zone,
			timeZoneName: "longOffset",
		})
			.formatToParts(at)
			.filter((part) => part.type === "timeZoneName")
			.map((part) => part.value)
			.join("");
	} catch {
		return undefined;
	}
}

/**
 * The line under the title that says which zone the days follow (myusage-gow.92): the days are
 * counted in the zone of the my-usage process, while the page draws times in the browser's. It is
 * there only when the two are at different offsets at `at`: Berlin and Paris are two names for one
 * offset and need no note, London and a zone fixed on UTC part ways while London keeps summer
 * time. Nothing when they agree, and nothing when either zone is missing or cannot be resolved
 * (the server could not name its zone, an older server sends none, this browser cannot name its
 * own zone and Intl reports none, or it doesn't know a name): a note that cannot say whether the
 * zones differ is left out, and this never throws.
 */
export function timeZoneNote(
	serverZone: string | null | undefined,
	browserZone: string | null | undefined,
	at: Date,
): string | undefined {
	if (serverZone === null || serverZone === undefined) return undefined;
	if (browserZone === null || browserZone === undefined) return undefined;
	const server = offsetAt(serverZone, at);
	const browser = offsetAt(browserZone, at);
	if (server === undefined || browser === undefined || server === browser)
		return undefined;
	return `Days are counted in ${serverZone} time; times show in the browser's zone, ${browserZone}.`;
}
