// Why a response ended, as a source records it (Claude Code's `message.stop_reason`): a short
// lowercase word like "tool_use", "end_turn" or "max_tokens". Anything else a line holds in that
// place (null, a number, a long or spaced or mixed-case string) is not read as one.
const STOP_REASON = /^[a-z_]{1,32}$/;

/** The value when it is such a word, else undefined. */
export function stopReasonOf(value: unknown): string | undefined {
	return typeof value === "string" && STOP_REASON.test(value)
		? value
		: undefined;
}
