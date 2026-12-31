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

// "claude-<tier>-..." or the older "claude-<version>-<tier>", reached after a gateway prefix
// ("anthropic/", Bedrock's "us.anthropic.") by a "/" or ".". Any tier word counts, so a new
// tier groups itself. A dotted version ("opus-4.7") never matters: only the tier word is read.
// The tier ends at "-", the end, or Vertex's "@date".
const CLAUDE_TIER = /(?:^|[/.])claude-(?:\d+(?:[-.]\d+)*-)?([a-z]+)(?:[-@]|$)/;

// A trailing date or version marker that names a snapshot of a model, not another model:
// "-2025-08-07", "-20250806", "-preview" (optionally dated "-05-06" or "-09-2025"), "-latest",
// "@20250929" and Bedrock's "-v1:0". Markers can stack ("o1-preview-2024-09-12"), so they are
// stripped until none is left.
const MARKER =
	/(?:-\d{4}-\d{2}-\d{2}|-\d{8}|-preview(?:-\d{2}-(?:\d{2}|\d{4}))?|-latest|@\d+|-v\d+:\d+)$/i;

/**
 * The family a model id belongs to. A Claude id is named by its tier, e.g.
 * "claude-sonnet-4-5-20250929" -> "Claude Sonnet" (the tier is read without regard to case).
 * Any other model is its own family: its id after the last "/" of a gateway path, with trailing
 * date and version markers removed, so "gpt-5" and "gpt-5-2025-08-07" share a row and
 * "gpt-5-codex" does not. The id's case is kept; the markers match without regard to case, so
 * "Gemini-2.5-Pro-Preview" shares a family with "Gemini-2.5-Pro".
 */
export function familyOf(model: string): string {
	const tier = CLAUDE_TIER.exec(model.toLowerCase())?.[1];
	if (tier) return `Claude ${tier[0]?.toUpperCase()}${tier.slice(1)}`;
	let family = model.slice(model.lastIndexOf("/") + 1);
	while (MARKER.test(family)) family = family.replace(MARKER, "");
	return family;
}

/**
 * What assistive technology says for a family. A family named by an id ("gpt-5") can have a
 * version labeled the same ("gpt-5", the undated one), and the two would read alike, so the
 * family is said as "gpt-5 family". Otherwise, and for a family of one model (which the table
 * shows as that model's plain row), it is just the name. What is seen never changes.
 */
export function spokenFamilyName(
	family: ModelFamily,
	labelFor: (key: string) => string,
): string {
	const shared =
		family.models.length > 1 &&
		family.models.some((row) => labelFor(row.key) === family.name);
	return shared ? `${family.name} family` : family.name;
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
