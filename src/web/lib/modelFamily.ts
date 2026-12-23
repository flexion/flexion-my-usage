// STUB (stage 1, red tests only): the real implementation lands in stage 2.
import type { ModelRow } from "./modelStacks";

/** One family row's worth of data: the versions beneath it and their summed totals. */
export interface ModelFamily {
	name: string;
	models: ModelRow[];
	tokens: number;
	notionalCost: number;
	unpricedTokens: number;
}

/** The family a model id belongs to, e.g. "claude-sonnet-4-5-20250929" -> "Claude Sonnet". */
export function familyOf(model: string): string {
	return model;
}

/** Groups ranked model rows by family, families ordered by cost descending. */
export function groupModelFamilies(_models: ModelRow[]): ModelFamily[] {
	return [];
}
