// The selected usage source, kept in the page URL's `source` query parameter beside the window
// (see useUrlParam). Null is all sources, and the URL then carries no parameter.
import { sourceFromSearch, sourceSearch } from "../../usage-source";
import { useUrlParam } from "./useUrlParam";

export function useSourceParam(): [
	string | null,
	(next: string | null) => void,
] {
	return useUrlParam(sourceFromSearch, sourceSearch);
}
