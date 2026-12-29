// Finds a model or family by typed words (myusage-gow.57). Stub: the tests come first.
import type { ModelFamily } from "./modelFamily";

/** One thing the model drawer's search lists: a model (by key) or a family (by name). */
export interface ModelMatch {
	/** What the By Model table opens: the model's key, or the family's name. */
	id: string;
	/** What the button reads: the model's label, or the family's name. */
	label: string;
	kind: "model" | "family";
}

export function findModels(
	_families: ModelFamily[],
	_query: string,
	_labelFor: (key: string) => string,
): ModelMatch[] {
	return [];
}
