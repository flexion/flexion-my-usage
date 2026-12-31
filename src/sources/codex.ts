import { readdir } from "node:fs/promises";
import { homedir } from "node:os";
import { basename, join } from "node:path";
import type { ListDirectory } from "./claude.js";
import { fileLines } from "./lines.js";
import { handleDiscoverError } from "./opencode.js";
import type {
	NormalizedUsageRow,
	SourceHandle,
	SourceReadOptions,
	UsageSource,
} from "./types.js";

// Codex CLI adapter: reads the session rollouts Codex writes as JSON Lines, one file per thread at
// <codex home>/sessions/YYYY/MM/DD/rollout-<local time>-<thread id>.jsonl. The codex home is
// CODEX_HOME when set and non-empty (it replaces ~/.codex, as Codex itself does), otherwise
// ~/.codex. Cold rollouts are later compressed in place to rollout-....jsonl.zst, so those are read
// too. A session archived in Codex has its rollout moved, under the same name, into the flat folder
// <codex home>/archived_sessions, which is read the same way. The folder is absent until a session
// is archived, which says nothing. A rollout present in both places is counted once, because a
// response is de-duplicated by its id across files (dedupeRows).
//
// A rollout is read as a stream of lines (see lines.ts), decompressed as it goes when it is a
// .jsonl.zst, one line parsed and dropped before the next, so a file of any size is read in a
// fixed amount of memory.
//
// The format was read from rollouts that codex-cli 0.175.0 wrote against a loopback stub provider
// and checked against openai/codex tag rust-v0.175.0 (codex-rs/protocol/src/protocol.rs and
// codex-rs/codex-api/src/sse/responses.rs). Each line is { timestamp, ordinal, type, payload }.
// Only these are read; everything else (message text, instructions, tool arguments, any other path, an event
// type this reader has never heard of) is parsed past and never inspected or kept:
//
//   session_meta        the first one: payload.id (the thread) and payload.model_provider. Its
//                       payload.cwd, a folder path, is the project of the rows that follow.
//   turn_context        payload.model, the model of the turns that follow, and payload.cwd, the
//                       project when a turn names one (the folder is looked at as a path only).
//   token_usage_record  one per completed response: payload.response_id (the Responses API
//                       response id), payload.model, and payload.usage, that response's own
//                       usage. `turn_token_usage` and `thread_token_usage` beside it are running
//                       totals; only the latter is read, to recognize the token_count that
//                       repeats it.
//   response_item       only to name a tool call: payload.type "function_call" or
//                       "custom_tool_call" (payload.name), "local_shell_call" ("local_shell") or
//                       "web_search_call" ("web_search"). A call belongs to the response whose usage
//                       record comes next, or, for a rollout with only token_count lines, whose
//                       row-making token_count does; a session_meta or turn_context drops the
//                       calls still waiting; the arguments or input the model sent, and
//                       every other response_item (the message text), are never read.
//   event_msg           with payload.type "token_count": payload.info.last_token_usage is the
//                       latest response's usage and info.total_token_usage the running total.
//                       Every response writes one right after its token_usage_record, so it is
//                       skipped there, paired by position (and by the record's thread_token_usage
//                       total, which it repeats). A rollout from before token_usage_record
//                       existed has only these, and no response id: the row's id is then built
//                       from the thread (the latest session_meta before the line), the running
//                       total and the model. The line's timestamp is
//                       left out on purpose: a fork copies the parent's lines, session_meta
//                       included, with fresh timestamps, so the copy gets the parent's id, while
//                       another thread with the same usage gets its own. Within a thread the id
//                       is unique because the total only grows. A token_count written again with
//                       the same total is the same response.
//
// A usage object is { input_tokens, cached_input_tokens, cache_write_input_tokens, output_tokens,
// reasoning_output_tokens, total_tokens }. Unlike opencode's buckets these overlap: input_tokens
// includes the cached and cache-write tokens, and output_tokens includes the reasoning tokens
// (total_tokens = input_tokens + output_tokens). They are split into disjoint buckets here, which
// is what pricing expects.
//
// The provider is session_meta's model_provider ("openai" for a default install, and assumed when
// a rollout has none), so a custom provider is priced by the model maker's list price.

const SOURCE = "codex";
// The folders under the codex home that hold rollouts: live sessions by day, and archived ones.
const ROLLOUT_FOLDERS = ["sessions", "archived_sessions"];
const DEFAULT_PROVIDER = "openai";
const ROLLOUT = /^rollout-.+\.jsonl(?:\.zst)?$/;
const ROLLOUT_SUFFIX = /\.jsonl(?:\.zst)?$/;
// response_item types that are a tool call named by `payload.name`, and those with a fixed name.
const NAMED_CALLS = new Set(["function_call", "custom_tool_call"]);
const FIXED_NAME_CALLS = new Map([
	["local_shell_call", "local_shell"],
	["web_search_call", "web_search"],
]);

function codexHome(): string {
	return process.env.CODEX_HOME || join(homedir(), ".codex");
}

function asRecord(value: unknown): Record<string, unknown> | undefined {
	return typeof value === "object" && value !== null
		? (value as Record<string, unknown>)
		: undefined;
}

// A usable string is a non-empty one.
function text(value: unknown): string | undefined {
	return typeof value === "string" && value !== "" ? value : undefined;
}

// A usable bucket is a finite, positive number; anything else counts as 0.
function bucket(value: unknown): number {
	return typeof value === "number" && Number.isFinite(value) && value > 0
		? value
		: 0;
}

function parseRecord(line: string): Record<string, unknown> | undefined {
	try {
		return asRecord(JSON.parse(line));
	} catch {
		return undefined;
	}
}

/** The name of the tool a response_item calls, or undefined when it is not a (nameable) call. */
function toolNameOf(payload: Record<string, unknown>): string | undefined {
	const type = text(payload.type);
	if (type === undefined) return undefined;
	const fixed = FIXED_NAME_CALLS.get(type);
	if (fixed !== undefined) return fixed;
	return NAMED_CALLS.has(type) ? text(payload.name) : undefined;
}

/** The disjoint buckets of one usage object; see the overlap note at the top of this file. */
function tokensOf(raw: Record<string, unknown>): NormalizedUsageRow["tokens"] {
	const cacheRead = bucket(raw.cached_input_tokens);
	const cacheWrite = bucket(raw.cache_write_input_tokens);
	const outputWithReasoning = bucket(raw.output_tokens);
	const reasoning = Math.min(
		bucket(raw.reasoning_output_tokens),
		outputWithReasoning,
	);
	return {
		input: Math.max(0, bucket(raw.input_tokens) - cacheRead - cacheWrite),
		output: outputWithReasoning - reasoning,
		reasoning,
		cacheRead,
		cacheWrite,
	};
}

/** The running total as a string, to tell one response's token_count from a repeat of it. */
function totalKey(total: Record<string, unknown>): string {
	return [
		total.input_tokens,
		total.cached_input_tokens,
		total.cache_write_input_tokens,
		total.output_tokens,
		total.reasoning_output_tokens,
	]
		.map(bucket)
		.join(":");
}

/** What a row needs that is not on its own line. */
interface Context {
	sessionId: string;
	provider: string;
	/** The folder the thread is working in: the latest cwd a session_meta or turn_context named. */
	project: string | undefined;
}

function parseRow(
	context: Context,
	messageId: string,
	model: string | undefined,
	record: Record<string, unknown>,
	usage: Record<string, unknown>,
	tools: string[],
): NormalizedUsageRow | undefined {
	const rawTimestamp = text(record.timestamp);
	if (!model || !rawTimestamp) return undefined;
	const timestamp = new Date(rawTimestamp);
	if (Number.isNaN(timestamp.getTime())) return undefined;
	const tokens = tokensOf(usage);
	// A response that reported no usage at all carries nothing to aggregate.
	if (
		tokens.input +
			tokens.output +
			tokens.reasoning +
			tokens.cacheRead +
			tokens.cacheWrite ===
		0
	) {
		return undefined;
	}
	return {
		source: SOURCE,
		provider: context.provider,
		model,
		timestamp,
		sessionId: context.sessionId,
		messageId,
		...(context.project === undefined ? {} : { project: context.project }),
		toolsReported: true,
		...(tools.length === 0 ? {} : { toolCalls: tools }),
		tokens,
	};
}

function tokenTotal(row: NormalizedUsageRow): number {
	return row.tokens.output + row.tokens.reasoning;
}

// The directory listing the scan uses, a seam so a failure in one directory is testable without
// depending on the OS or the calling user's permissions.
const listDirectory: ListDirectory = (path) =>
	readdir(path, { withFileTypes: true });

// One directory that vanished or cannot be read (removed mid-scan, EACCES) is skipped like any
// other ignorable discovery error; it must not drop the other days' rollouts.
export async function discoverRollouts(
	directory: string,
	list: ListDirectory,
): Promise<SourceHandle[]> {
	try {
		const entries = await list(directory);
		const found = await Promise.all(
			entries.map(async (entry): Promise<SourceHandle[]> => {
				const path = join(directory, entry.name);
				if (entry.isDirectory()) return discoverRollouts(path, list);
				return entry.isFile() && ROLLOUT.test(entry.name)
					? [{ source: SOURCE, path }]
					: [];
			}),
		);
		return found.flat();
	} catch (error) {
		return handleDiscoverError(error);
	}
}

// read() takes the chunk size a rollout is read in, so a test can force many chunks on a small
// file. Lives on this source's own type, like opencode's, not on the shared SourceReadOptions.
export interface ReadOptions extends SourceReadOptions {
	chunkSize?: number;
}

// The first session_meta's payload wherever it sits in the rollout: an older rollout can have
// token_counts before it, and they still belong to its thread. It is looked for in a first pass
// that stops at the line, which is the first line of any rollout Codex writes now.
async function firstSessionMeta(
	path: string,
	options: ReadOptions,
): Promise<Record<string, unknown> | undefined> {
	for await (const line of fileLines(path, options)) {
		const record = parseRecord(line);
		if (record?.type === "session_meta") return asRecord(record.payload);
	}
	return undefined;
}

export const codexSource = {
	name: SOURCE,

	async discover(): Promise<SourceHandle[]> {
		const home = codexHome();
		const found = await Promise.all(
			ROLLOUT_FOLDERS.map((folder) =>
				discoverRollouts(join(home, folder), listDirectory),
			),
		);
		return found.flat();
	},

	async read(
		handle: SourceHandle,
		options: ReadOptions = {},
	): Promise<NormalizedUsageRow[]> {
		const meta = await firstSessionMeta(handle.path, options);
		// The thread's own id keeps the legacy response ids apart per thread; the rows belong to the
		// session that started the thread (session_id), which for a sub-agent or review thread is not
		// the thread's own id.
		const threadId =
			text(meta?.id) ?? basename(handle.path).replace(ROLLOUT_SUFFIX, "");
		const context: Context = {
			sessionId: text(meta?.session_id) ?? threadId,
			provider: text(meta?.model_provider) ?? DEFAULT_PROVIDER,
			project: undefined,
		};

		const byMessageId = new Map<string, NormalizedUsageRow>();
		const keep = (row: NormalizedUsageRow | undefined) => {
			const seen = row && byMessageId.get(row.messageId);
			// Of a response written more than once, usage only grows as it streams: keep the fullest.
			// Reasoning counts as output here; dedupeRows compares the plain output only, so across
			// files it can keep a different copy of a response that grew only in reasoning.
			if (row && (!seen || tokenTotal(row) > tokenTotal(seen))) {
				byMessageId.set(row.messageId, row);
			}
		};
		const totals = new Set<string>();
		let model: string | undefined;
		// The thread a line belongs to: the latest session_meta before it. A fork copies its
		// parent's session_meta along with the lines, so copies share the parent's scope.
		let scope = threadId;
		// Whether the last token_usage_record that produced a row has not yet met its token_count.
		let awaitingCount = false;
		// The thread total the pending record carries, whose count repeats it; undefined when the
		// record has none, and then only its position pairs it with its count.
		let pendingTotal: string | undefined;
		// The tool calls named since the last response's usage, for the response that comes next.
		let calls: string[] = [];
		// The calls a token_usage_record that made no row took, for the legacy token_count that
		// reads as that response. The next record, the legacy row, a session_meta or a turn_context drops them.
		let held: string[] = [];
		for await (const line of fileLines(handle.path, options)) {
			const record = parseRecord(line);
			const payload = asRecord(record?.payload);
			if (!record || !payload) continue;
			if (record.type === "session_meta") {
				// Calls with no usage record after them belong to an interrupted turn, not the next.
				calls = [];
				held = [];
				scope = text(payload.id) ?? scope;
				context.project = text(payload.cwd) ?? context.project;
			} else if (record.type === "turn_context") {
				calls = [];
				held = [];
				model = text(payload.model) ?? model;
				context.project = text(payload.cwd) ?? context.project;
			} else if (record.type === "response_item") {
				const name = toolNameOf(payload);
				if (name !== undefined) calls.push(name);
			} else if (record.type === "token_usage_record") {
				const responseId = text(payload.response_id);
				const usage = asRecord(payload.usage);
				const row =
					responseId && usage
						? parseRow(
								context,
								responseId,
								text(payload.model) ?? model,
								record,
								usage,
								calls,
							)
						: undefined;
				keep(row);
				held = row ? [] : calls;
				calls = [];
				// A record that produced no row leaves its token_count to be read as a legacy one.
				awaitingCount = row !== undefined;
				const thread = asRecord(payload.thread_token_usage);
				pendingTotal = row && thread ? totalKey(thread) : undefined;
				if (pendingTotal) totals.add(pendingTotal);
			} else if (
				record.type === "event_msg" &&
				payload.type === "token_count"
			) {
				const info = asRecord(payload.info);
				const total = asRecord(info?.total_token_usage);
				const last = asRecord(info?.last_token_usage);
				if (!total || !last) continue;
				const key = totalKey(total);
				// A total already seen is the same response written again. It is the count a pending
				// record is waiting for only when it repeats that record's own thread total; any
				// other seen total is a stale repeat and leaves the pairing open.
				if (totals.has(key)) {
					if (key === pendingTotal) awaitingCount = false;
					continue;
				}
				totals.add(key);
				if (awaitingCount) {
					awaitingCount = false;
					continue;
				}
				const carried = held;
				held = [];
				keep(
					parseRow(
						context,
						`legacy:${scope}:${key}:${model}`,
						model,
						record,
						last,
						[...carried, ...calls],
					),
				);
				calls = [];
			}
		}
		return [...byMessageId.values()];
	},
} satisfies UsageSource;
