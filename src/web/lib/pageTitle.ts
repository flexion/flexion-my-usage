import { sourceLabel } from "../../usage-source";
import { selectionLabel, type WindowSelection } from "../../usage-window";
import { formatCurrency } from "./formatters";

/** The page's name: the tab's title while no answer is on show (loading, an error, an unreadable range). */
export const PAGE_TITLE = "my-usage";

/**
 * The tab's title for an answer on show (myusage-gow.84): the window's notional cost, the window
 * (a fixed one's name, or a range's two days) and the source when one is chosen, ahead of the
 * page's name, e.g. "$412.10 · Last 30 days · Claude Code - my-usage". The cost is written as the
 * tiles write it.
 */
export function pageTitle(
	notionalCost: number,
	selection: WindowSelection,
	source: string | null,
): string {
	const parts = [formatCurrency(notionalCost), selectionLabel(selection)];
	if (source !== null) parts.push(sourceLabel(source));
	return `${parts.join(" · ")} - ${PAGE_TITLE}`;
}
