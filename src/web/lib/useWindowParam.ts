// The selected time window, kept in the page URL's `window` query parameter (see useUrlParam).
import {
	type UsageWindow,
	windowFromSearch,
	windowSearch,
} from "../../usage-window";
import { useUrlParam } from "./useUrlParam";

export function useWindowParam(): [UsageWindow, (next: UsageWindow) => void] {
	return useUrlParam(windowFromSearch, windowSearch);
}
