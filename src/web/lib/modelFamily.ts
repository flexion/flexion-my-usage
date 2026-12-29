// Groups the By Model table's rows into families (Claude Sonnet, Claude Opus, ...), so the
// many dated versions of one tier collapse under a single line.
import { compareByMeasure, type RankMeasure } from "./modelRanking";
import type { ModelRow } from "./modelStacks";

/** One family row's worth of data: the versions beneath it and their summed totals. */
export interface ModelFamily {
	name: string;
	models: ModelRow[];
	tokens: number;
	notionalCost: number;
	unpricedTokens: number;
	responses: number;
	/** True when any version in the family was priced from a local override. */
	overridden?: true;
	/** True when any version in the family was priced at the maker's list price. */
	listPriced?: true;
}

const OTHER = "Other";

// "claude-<tier>-..." or the older "claude-<version>-<tier>", reached after a gateway prefix
// ("anthropic/", Bedrock's "us.anthropic.") by a "/" or ".". Any tier word counts, so a new
// tier groups itself. A dotted version ("opus-4.7") never matters: only the tier word is read.
const CLAUDE_TIER = /(?:^|[/.])claude-(?:\d+(?:[-.]\d+)*-)?([a-z]+)(?:-|$)/;

/**
 * The family a model id belongs to, e.g. "claude-sonnet-4-5-20250929" -> "Claude Sonnet".
 * Only Claude ids are grouped; every other vendor's model (gpt-5, gemini-*, grok-*) lands in
 * "Other" on purpose, as a single bucket rather than a per-vendor guess.
 */
export function familyOf(model: string): string {
	const tier = CLAUDE_TIER.exec(model.toLowerCase())?.[1];
	return tier ? `Claude ${tier[0]?.toUpperCase()}${tier.slice(1)}` : OTHER;
}

/**
 * Groups ranked model rows by family. Versions keep their input order; families come out by
 * the chosen measure descending, then cost, tokens and responses, then name, so the order is
 * stable.
 */
export function groupModelFamilies(
	models: ModelRow[],
	measure: RankMeasure,
): ModelFamily[] {
	const families = new Map<string, ModelFamily>();
	for (const row of models) {
		const name = familyOf(row.model);
		const family = families.get(name) ?? {
			name,
			models: [],
			tokens: 0,
			notionalCost: 0,
			unpricedTokens: 0,
			responses: 0,
		};
		family.models.push(row);
		family.tokens += row.tokens;
		family.notionalCost += row.notionalCost;
		family.unpricedTokens += row.unpricedTokens;
		family.responses += row.responses;
		if (row.overridden) family.overridden = true;
		if (row.listPriced) family.listPriced = true;
		families.set(name, family);
	}
	const compare = compareByMeasure(measure);
	return [...families.values()].sort(
		(a, b) => compare(a, b) || a.name.localeCompare(b.name),
	);
}
