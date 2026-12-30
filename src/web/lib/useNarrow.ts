import { useSyncExternalStore } from "react";
import { isNarrow } from "./narrow";

function subscribe(onChange: () => void) {
	window.addEventListener("resize", onChange);
	return () => window.removeEventListener("resize", onChange);
}

const read = () => isNarrow(window.innerWidth);

/** Whether the window is narrow now (see isNarrow), re-read when it is resized. */
export function useNarrow(): boolean {
	return useSyncExternalStore(subscribe, read);
}
