// The day route's contract (myusage-gow.32): the individual responses of one local calendar day,
// which the Daily Cost drawer lists under its per-model totals. Shared by the server (which
// builds the answer, see day-responses.ts) and the page (which asks for it). Kept free of imports
// on purpose, like usage-version.ts: src/web/ type-checks against this file under its own
// DOM-only tsconfig.

/** Where the server serves one day's responses and the page asks for them. */
export const DAY_PATH = "/api/usage/day";

/** The query parameter carrying the day (YYYY-MM-DD), on the day route. */
export const DAY_PARAM = "day";

/** The most responses one answer lists: the newest of the day. */
export const MAX_DAY_RESPONSES = 500;

/**
 * One response, with what the readers keep of it and nothing more: no message text, no tool
 * input, only counts and names of the model and source.
 */
export interface DayResponse {
	/** When the response completed, as an ISO timestamp; the page shows it in local time. */
	time: string;
	source: string;
	provider: string;
	model: string;
	input: number;
	cacheRead: number;
	cacheWrite: number;
	/** Output tokens, not counting reasoning (priced as output, kept apart as the readers keep it). */
	output: number;
	reasoning: number;
	/** Notional cost in USD; null when no published rate covers the model (not 0). */
	cost: number | null;
	/** How many tools it called; null for a source whose tool calls are not read, 0 for none. */
	tools: number | null;
	/**
	 * Why it ended ("tool_use", "end_turn", "max_tokens", ...), a lowercase word; null for a source
	 * that reports none (Codex, opencode).
	 */
	stopReason: string | null;
	/** How long the response took, in milliseconds; null when the source does not report one. */
	responseMs: number | null;
}

/** One day's answer: its responses, newest first, and how many the day holds in all. */
export interface DayResponses {
	/** The local calendar day asked for, YYYY-MM-DD. */
	day: string;
	/** Every response on the day (of the source asked for), whether or not all are listed. */
	total: number;
	/** At most MAX_DAY_RESPONSES, newest first. */
	responses: DayResponse[];
}
