// Opens the page at the section its URL's #hash names. The browser does this itself on load, but
// the sections don't exist yet then (the data is still loading), so the jump finds nothing; this
// does it once the page is ready. Only the first time: after that the reader is scrolling on their
// own, and reloading data for a new time window must not pull them back to the hash.
import { useEffect, useRef } from "react";

/** The id a #hash names, or null when there is none or it is not valid percent-encoding. */
function hashId(hash: string): string | null {
	if (hash.length <= 1) return null;
	try {
		return decodeURIComponent(hash.slice(1));
	} catch {
		return null;
	}
}

export function useScrollToHash(ready: boolean): void {
	const done = useRef(false);
	useEffect(() => {
		if (!ready || done.current) return;
		done.current = true;
		const id = hashId(window.location.hash);
		if (id !== null) document.getElementById(id)?.scrollIntoView();
	}, [ready]);
}
