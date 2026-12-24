// A choice kept in the page URL's query string, so a reload (or a shared link) lands on the same
// one: the time window (useWindowParam) and the usage source (useSourceParam). Choosing adds a
// history entry, and the browser's back/forward buttons move between them, so the hook listens for
// `popstate` too. The two choices share the query string, each writing only its own parameter.
import { useCallback, useEffect, useState } from "react";

export function useUrlParam<T>(
	read: (search: string) => T,
	write: (search: string, next: T) => string,
	/** Whether two choices are the same one; choices made of objects need this, strings don't. */
	same: (a: T, b: T) => boolean = Object.is,
): [T, (next: T) => void] {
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
		(next: T) => {
			if (same(next, selected)) return;
			const { pathname, search, hash } = window.location;
			window.history.pushState(
				null,
				"",
				`${pathname}${write(search, next)}${hash}`,
			);
			setSelected(next);
		},
		[selected, write, same],
	);

	return [selected, choose];
}
