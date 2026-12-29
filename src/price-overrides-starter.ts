// The starter price-overrides.json the page offers for the models no published rate covered
// (myusage-gow.36). Shared by the page and the Node side, so kept free of imports on purpose, like
// usage-payload.ts: src/web/ type-checks against this file under its own DOM-only tsconfig. The
// Node-side test feeds the text to the real overrides reader, which is what keeps the key format
// here and the one pricing-overrides.ts splits at the first slash from drifting apart.

/** A model as the override file names it: the provider as recorded, then the model id. */
export interface OverrideModel {
	provider: string;
	model: string;
}

/** The override file's key for a model: the provider, a slash, the model id as recorded. */
export function overrideKeyText(m: OverrideModel): string {
	return `${m.provider}/${m.model}`;
}

/**
 * Valid JSON with one entry per model and both rates null, for a person to fill in. Saved
 * unfilled the overrides reader refuses it and names the missing rate, so nothing prices by
 * accident.
 */
export function starterOverrides(models: readonly OverrideModel[]): string {
	const entries: Record<string, { input: null; output: null }> = {};
	for (const m of models)
		entries[overrideKeyText(m)] = { input: null, output: null };
	return JSON.stringify(entries, null, 2);
}
