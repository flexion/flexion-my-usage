// The selected time window, kept in the page URL's `window` query parameter, with a custom date
// range's `from` and `to` beside it (see useUrlParam). What the URL holds can be a range that
// doesn't check out (an edited link): that is kept too, with the reason, so the page can show it
// beside its fields instead of loading some other window.
import { useCallback } from "react";
import {
	type DateRange,
	rangeSearch,
	selectionFromSearch,
	type WindowSelection,
	windowSearch,
} from "../../usage-window";
import { useUrlParam } from "./useUrlParam";

/** The URL's window: what to show (for a bad range, what was typed) and why not, if it can't be. */
export interface WindowChoice {
	selection: WindowSelection;
	/** Why the range in the URL can't be shown; null when it can. */
	problem: string | null;
}

const sameRange = (a: DateRange, b: DateRange) =>
	a.from === b.from && a.to === b.to;

function sameSelection(a: WindowSelection, b: WindowSelection): boolean {
	return typeof a === "string" || typeof b === "string"
		? a === b
		: sameRange(a, b);
}

function sameChoice(a: WindowChoice, b: WindowChoice): boolean {
	return a.problem === b.problem && sameSelection(a.selection, b.selection);
}

function writeChoice(search: string, next: WindowChoice): string {
	return typeof next.selection === "string"
		? windowSearch(search, next.selection)
		: rangeSearch(search, next.selection);
}

/**
 * `now` is asked on every read of the URL, so a page left open past midnight checks a range
 * against the day it is then.
 */
export function useWindowParam(
	now: () => Date,
): [WindowChoice, (next: WindowSelection) => void] {
	const read = useCallback(
		(search: string): WindowChoice => {
			const result = selectionFromSearch(search, now());
			return result.ok
				? { selection: result.selection, problem: null }
				: {
						selection: { from: result.from, to: result.to },
						problem: result.message,
					};
		},
		[now],
	);
	const [choice, choose] = useUrlParam(read, writeChoice, sameChoice);
	const pick = useCallback(
		(selection: WindowSelection) => choose({ selection, problem: null }),
		[choose],
	);
	return [choice, pick];
}
