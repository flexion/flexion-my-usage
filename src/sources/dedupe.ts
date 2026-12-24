import type { NormalizedUsageRow } from "./types.js";

/**
 * Collapses rows that describe one response seen twice: the same `messageId` from the same
 * source. A Claude Code session that was resumed or forked starts a new transcript holding a
 * copy of the earlier responses, so a source's own per-file de-duplication cannot see them
 * (myusage-gow.9). Ids are only compared within a source; two sources may reuse an id.
 *
 * Of several copies the one with the most output tokens is kept, since a response's usage only
 * grows while it streams and a copy cut short has less. On a tie a copy with a duration beats
 * one without (a copy made where the prompt before it was not carried over has none), else the
 * first one stays. The first
 * occurrence's position is kept, so the result follows the input order.
 */
export function dedupeRows(rows: NormalizedUsageRow[]): NormalizedUsageRow[] {
	const kept = new Map<string, NormalizedUsageRow>();
	for (const row of rows) {
		const key = `${row.source}\u0000${row.messageId}`;
		const seen = kept.get(key);
		if (
			!seen ||
			row.tokens.output > seen.tokens.output ||
			(row.tokens.output === seen.tokens.output &&
				seen.durationMs === undefined &&
				row.durationMs !== undefined)
		) {
			kept.set(key, row);
		}
	}
	return [...kept.values()];
}
