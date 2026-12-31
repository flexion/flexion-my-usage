/**
 * The name of a time zone, if Intl can work with it (myusage-gow.92). Node names the zone of the
 * process through `Intl.DateTimeFormat().resolvedOptions().timeZone`, but cannot always: a TZ it
 * doesn't know (`Foo/Bar`) leaves it undefined on some versions and "Etc/Unknown" on others, and
 * Intl itself rejects that name. A name Intl rejects is no use to the page, which has to resolve it
 * in its own Intl, so it comes out as null, the same as no name at all.
 */
export function usableZoneName(name: string | undefined): string | null {
	if (name === undefined) return null;
	try {
		Intl.DateTimeFormat("en-US", { timeZone: name });
		return name;
	} catch {
		return null;
	}
}
