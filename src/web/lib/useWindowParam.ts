// The selected time window, kept in the page URL's `window` query parameter so a reload (or a
// shared link) lands on the same one. Choosing a window adds a history entry, and the browser's
// back/forward buttons move between them, so the hook listens for `popstate` too.
import { useCallback, useEffect, useState } from "react";
import {
	type UsageWindow,
	windowFromSearch,
	windowSearch,
} from "../../usage-window";

export function useWindowParam(): [UsageWindow, (next: UsageWindow) => void] {
	const [selected, setSelected] = useState(() =>
		windowFromSearch(window.location.search),
	);

	useEffect(() => {
		const onPopState = () =>
			setSelected(windowFromSearch(window.location.search));
		window.addEventListener("popstate", onPopState);
		return () => window.removeEventListener("popstate", onPopState);
	}, []);

	const choose = useCallback(
		(next: UsageWindow) => {
			if (next === selected) return;
			const { pathname, search, hash } = window.location;
			window.history.pushState(
				null,
				"",
				`${pathname}${windowSearch(search, next)}${hash}`,
			);
			setSelected(next);
		},
		[selected],
	);

	return [selected, choose];
}
