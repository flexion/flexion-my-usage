/**
 * The offset from UTC that `zone` has at `at`, written as Intl writes it ("GMT+01:00", "GMT" at
 * zero). Daylight saving is in it, so it is a fact about that moment, not about the zone's name.
 */
function offsetAt(zone: string, at: Date): string {
	return new Intl.DateTimeFormat("en-US", {
		timeZone: zone,
		timeZoneName: "longOffset",
	})
		.formatToParts(at)
		.filter((part) => part.type === "timeZoneName")
		.map((part) => part.value)
		.join("");
}

/**
 * The line under the title that says which zone the days follow (myusage-gow.92): the days are
 * counted in the zone of the my-usage process, while the page draws times in the browser's. It is
 * there only when the two are at different offsets at `at`: Berlin and Paris are two names for one
 * offset and need no note, London and a zone fixed on UTC part ways while London keeps summer
 * time. Nothing when they agree.
 */
export function timeZoneNote(
	serverZone: string,
	browserZone: string,
	at: Date,
): string | undefined {
	if (offsetAt(serverZone, at) === offsetAt(browserZone, at)) return undefined;
	return `Days are counted in ${serverZone} time; times show in the browser's zone, ${browserZone}.`;
}
