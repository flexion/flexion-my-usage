// Finds a model or family by typed words (myusage-gow.57), for the model drawer's "Find a model"
// field. The rule is the hosted dashboard's (filterPickerOptions in web/src/lib/familySeries.js):
// the query is words, each of which has to start a word of the thing searched, in any order, with
// case ignored and - . _ : / and spaces all the same separator. Only ids and names are searched.
import { type ModelFamily, spokenFamilyName } from "./modelFamily";

/** One thing the model drawer's search lists: a model (by key) or a family (by name). */
export interface ModelMatch {
	/** What the By Model table opens: the model's key, or the family's name. */
	id: string;
	/** What the button reads: the model's label, or the family's name. */
	label: string;
	/** What assistive technology says: the label, with "family" after a family that shares it with a version. */
	spokenName: string;
	kind: "model" | "family";
}

const SEPARATORS = /[-._:/\s]+/;

/** The words of some text: lower case, split at every separator, none of them empty. */
export function searchWords(text: string): string[] {
	return text
		.toLowerCase()
		.split(SEPARATORS)
		.filter((word) => word !== "");
}

/** True when every query word starts some word of the text. */
function hasAllWords(query: string[], text: string): boolean {
	const words = searchWords(text);
	return query.every((part) => words.some((word) => word.startsWith(part)));
}

/**
 * The families and models whose words contain every word of the query, in the order the
 * families are given: a family ahead of its versions, and a version only when it matches
 * itself. A model matches on its label and its provider/model key, a family on its name. A
 * family of one model is not listed as a family, as the By Model table shows it as that
 * model's row. A query with no words matches nothing.
 */
export function findModels(
	families: ModelFamily[],
	query: string,
	labelFor: (key: string) => string,
): ModelMatch[] {
	const wanted = searchWords(query);
	if (wanted.length === 0) return [];
	const found: ModelMatch[] = [];
	for (const family of families) {
		if (family.models.length > 1 && hasAllWords(wanted, family.name))
			found.push({
				id: family.name,
				label: family.name,
				spokenName: spokenFamilyName(family, labelFor),
				kind: "family",
			});
		for (const row of family.models) {
			const label = labelFor(row.key);
			if (hasAllWords(wanted, `${label} ${row.key}`))
				found.push({ id: row.key, label, spokenName: label, kind: "model" });
		}
	}
	return found;
}
