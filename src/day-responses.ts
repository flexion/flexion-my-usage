// What the day route answers (myusage-gow.32): one local calendar day's individual responses,
// newest first, picked from the rows the server already holds in memory (the same columns every
// other section sweeps, see aggregate.ts). Pure: a table and a day in, plain data out.
import type { RowTable } from "./aggregate.js";
import { stopReasonOf } from "./sources/stop-reason.js";
import {
	DAY_PARAM,
	type DayResponse,
	type DayResponses,
	MAX_DAY_RESPONSES,
} from "./usage-day.js";
import { isDay } from "./usage-window.js";

export type DayRead =
	{ ok: true; day: string } | { ok: false; message: string };

/** The day named by a request's query, or the reason it cannot be read (for the 400's body). */
export function dayFromSearch(search: string): DayRead {
	const day = new URLSearchParams(search).get(DAY_PARAM);
	return isDay(day)
		? { ok: true, day }
		: { ok: false, message: "The day must be a real day, written YYYY-MM-DD." };
}

/**
 * The same number `aggregate.ts` files a row under: the local calendar day as a day-count from
 * the epoch, built from the day's own digits, so a 23-hour or 25-hour day is still one day.
 */
function dayNumberOf(day: string): number {
	return (
		Date.UTC(
			Number(day.slice(0, 4)),
			Number(day.slice(5, 7)) - 1,
			Number(day.slice(8, 10)),
		) / 86_400_000
	);
}

/**
 * The responses made on local calendar day `day` (which must pass isDay), newest first, at most
 * MAX_DAY_RESPONSES of them, with the day's full count. `source` keeps one source's responses, all
 * of them when null. Responses at the same instant keep the order they were read in (the sort is
 * stable).
 */
export function selectDayResponses(
	table: RowTable,
	day: string,
	source: string | null,
): DayResponses {
	const wanted = dayNumberOf(day);
	const found: number[] = [];
	for (let i = 0; i < table.length; i++) {
		if (table.day[i] !== wanted) continue;
		if (
			source !== null &&
			(table.rows[i] as { source: string }).source !== source
		)
			continue;
		found.push(i);
	}
	found.sort(
		(a, b) => (table.madeAt[b] as number) - (table.madeAt[a] as number),
	);
	return {
		day,
		total: found.length,
		responses: found
			.slice(0, MAX_DAY_RESPONSES)
			.map((i) => responseAt(table, i)),
	};
}

function responseAt(table: RowTable, i: number): DayResponse {
	const row = table.rows[i] as RowTable["rows"][number];
	return {
		time: row.timestamp.toISOString(),
		source: row.source,
		provider: row.provider,
		model: row.model,
		input: row.tokens.input,
		cacheRead: row.tokens.cacheRead,
		cacheWrite: row.tokens.cacheWrite,
		output: row.tokens.output,
		reasoning: row.tokens.reasoning,
		cost: row.unpriced ? null : row.notionalCost,
		// A source that reads tool calls and saw none called none; one that does not read them says nothing.
		tools: row.toolsReported ? (row.toolCalls?.length ?? 0) : null,
		stopReason: stopReasonOf(row.stopReason) ?? null,
		responseMs: row.durationMs ?? null,
	};
}

/** The route's body for one day. */
export function dayResponsesJson(
	table: RowTable,
	day: string,
	source: string | null,
): string {
	return JSON.stringify(selectDayResponses(table, day, source));
}
