// A choice kept in the page URL's query string, so a reload (or a shared link) lands on the same
// one: the time window (useWindowParam), the usage source (useSourceParam), the By Model rank and
// Distribution measure, and the Projects, Sessions, Skills and Response latency table sorts.
// Choosing adds a history entry (unless the URL would not change), and the browser's back/forward
// buttons move between them, so the hook listens for `popstate` too. The choices share the query
// string, each writing only its own parameter.
// A choice that is the same place drawn differently (the Daily Cost card's toggles, a table sort)
// asks to replace the current entry instead, through the setter's second argument.
import { useCallback, useEffect, useState } from "react";

/** Whether a change adds a history entry (Back undoes it) or rewrites the current one. */
export type HistoryMode = "push" | "replace";

export function useUrlParam<T>(
	read: (search: string) => T,
	write: (search: string, next: T) => string,
	/** Whether two choices are the same one; choices made of objects need this, strings don't. */
	same: (a: T, b: T) => boolean = Object.is,
): [T, (next: T, mode?: HistoryMode) => void] {
	const [selected, setSelected] = useState(() => read(window.location.search));

	useEffect(() => {
		// The one already held when the choice is unchanged, so nothing downstream sees a new value.
		const onPopState = () =>
			setSelected((held) => {
				const next = read(window.location.search);
				return same(held, next) ? held : next;
			});
		window.addEventListener("popstate", onPopState);
		return () => window.removeEventListener("popstate", onPopState);
	}, [read, same]);

	const choose = useCallback(
		(next: T, how: HistoryMode = "push") => {
			if (same(next, selected)) return;
			const { pathname, search, hash } = window.location;
			const written = write(search, next);
			// A choice that differs only in what the page knows about it (a range that was refused
			// and now is not) leaves the URL as it is: that is no new place to go back to.
			if (written === search || how === "replace")
				window.history.replaceState(null, "", `${pathname}${written}${hash}`);
			else window.history.pushState(null, "", `${pathname}${written}${hash}`);
			setSelected(next);
		},
		[selected, write, same],
	);

	return [selected, choose];
}
