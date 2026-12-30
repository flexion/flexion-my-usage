// Usage-source adapter seam. See docs/design/slice-1.md.
// Tracked: myusage-4xu.3 (opencode reader), myusage-ocq (pluggable sources).

/** One assistant response's usage, normalized across sources. */
export interface NormalizedUsageRow {
	/** Which source produced this row, e.g. "opencode". */
	source: string;
	/** Provider as stored by the source, e.g. "amazon-bedrock", "openai". */
	provider: string;
	/** Model id in the source's own form (normalized to canonical at pricing time). */
	model: string;
	/** Response completion time. */
	timestamp: Date;
	sessionId: string;
	/** Stable per-response id, used as the idempotency key. */
	messageId: string;
	/**
	 * How long the response took to arrive, in milliseconds; absent when the source cannot say.
	 * Sources measure it differently (opencode: creation to completion; Claude Code: from the
	 * prompt or tool result before it to the response's last line), so it is absent rather than
	 * 0 when unknown, and never zero or negative.
	 */
	durationMs?: number;
	/**
	 * The folder the response was made in, as the source records it (Claude Code's `cwd`, Codex's
	 * `cwd`, opencode's session `directory`): a path, never anything read from inside it. Absent
	 * when the source has none, which the Projects section files under "unknown".
	 */
	project?: string;
	/**
	 * Set by a source whose usage has no separate reasoning count (Claude Code counts thinking
	 * tokens inside `output`), so `tokens.reasoning` is 0 because the split is unknown, not
	 * because the model did not reason. Absent for sources that report reasoning separately.
	 * The Efficiency section leaves such rows' output out of the reasoning share.
	 */
	reasoningUnreported?: true;
	/**
	 * Set by a source whose transcripts record which skills ran (Claude Code), so a row with no
	 * `skill` means "ran outside any skill", not "unknown". Absent for sources with no skill data
	 * (opencode); the Skills section leaves those rows out of its coverage figure.
	 */
	skillsReported?: true;
	/**
	 * The skill this response ran inside: the last one invoked earlier in the same turn, by name
	 * only. A response that merely invokes a skill is not inside it (it is the one deciding to).
	 */
	skill?: string;
	/** Names of the skills this response invoked, one entry per call (a repeat is two calls). */
	skillInvocations?: string[];
	/**
	 * Set by a source whose transcripts record which tools each response called (Claude Code,
	 * Codex), so a row with no `toolCalls` means "called no tool", not "unknown". Absent for
	 * sources whose tool calls this reader does not read (opencode); the Efficiency section leaves
	 * those rows out of its tool-use rate and says "not read" when nothing in the window reports it.
	 */
	toolsReported?: true;
	/**
	 * The names of the tools this response called, one entry per call (a repeat is two calls),
	 * and nothing else: never what the model sent a tool. Absent when the response called none.
	 */
	toolCalls?: string[];
	/**
	 * Why the response ended (Claude Code's `message.stop_reason`: "tool_use", "end_turn",
	 * "max_tokens", ...): a lowercase word of letters and underscores, at most 32 characters.
	 * Absent when the source records none (Codex, opencode) or the value is not such a word.
	 */
	stopReason?: string;
	/**
	 * Every bucket must be finite and non-negative before `UsageSource.read()` returns the row.
	 * Nothing downstream re-clamps the bucket values themselves (`pricing.ts`'s `count()` guards
	 * only the cost math, not the raw tokens): `price()` copies these values unchanged onto
	 * `PricedRow.tokens`, and `aggregate.ts`'s `tokenTotal` sums them as given.
	 * The opencode adapter holds this via its own `bucket()` clamp (see opencode.ts); any future
	 * adapter must do the same, or its NaN/negative values will silently corrupt aggregated
	 * totals.
	 */
	tokens: {
		input: number;
		output: number;
		reasoning: number;
		cacheRead: number;
		/** Both kinds of cache write together: the count shown on the page and in the CSV. */
		cacheWrite: number;
		/**
		 * The part of `cacheWrite` written to the 1-hour cache (Claude Code's
		 * `cache_creation.ephemeral_1h_input_tokens`), which a table entry may price higher than the
		 * 5-minute write. Absent when none were, or the source does not say; never above `cacheWrite`.
		 */
		cacheWrite1h?: number;
	};
}

/** A located local session store for a given source. */
export interface SourceHandle {
	source: string;
	path: string;
}

/**
 * A session file's size in bytes and modification time in milliseconds: what a live-refresh look
 * compares with the last look's to tell whether the file is worth reading again (myusage-gow.62).
 */
export interface FileStamp {
	size: number;
	mtimeMs: number;
}

/** A pluggable usage source (one per agent/tool). */
export interface UsageSource {
	readonly name: string;
	/** Locate this source's local store(s); empty when the source is not present. */
	discover(): Promise<SourceHandle[]>;
	/**
	 * Read normalized per-response usage from a handle. Token buckets must already be finite,
	 * non-negative numbers on return; see `NormalizedUsageRow.tokens`.
	 */
	read(
		handle: SourceHandle,
		options?: SourceReadOptions,
	): Promise<NormalizedUsageRow[]>;
}

/** What a caller can ask of one `read`: where its one-line notes go (stderr when not given). */
export interface SourceReadOptions {
	warn?: (message: string) => void;
}
