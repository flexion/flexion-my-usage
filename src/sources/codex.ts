import { readdir, readFile } from "node:fs/promises";
import { homedir } from "node:os";
import { basename, join } from "node:path";
import { zstdDecompressSync } from "node:zlib";
import type { ListDirectory } from "./claude.js";
import { handleDiscoverError } from "./opencode.js";
import type { NormalizedUsageRow, SourceHandle, UsageSource } from "./types.js";

// Codex CLI adapter: reads the session rollouts Codex writes as JSON Lines, one file per thread at
// <codex home>/sessions/YYYY/MM/DD/rollout-<local time>-<thread id>.jsonl. The codex home is
// CODEX_HOME when set and non-empty (it replaces ~/.codex, as Codex itself does), otherwise
// ~/.codex. Cold rollouts are later compressed in place to rollout-....jsonl.zst, so those are read
// too.
//
// The format was read from rollouts that codex-cli 0.175.0 wrote against a loopback stub provider
// and checked against openai/codex tag rust-v0.175.0 (codex-rs/protocol/src/protocol.rs and
// codex-rs/codex-api/src/sse/responses.rs). Each line is { timestamp, ordinal, type, payload }.
// Only these are read; everything else (message text, instructions, tool calls, paths, an event
// type this reader has never heard of) is parsed past and never inspected or kept:
//
//   session_meta        the first one: payload.id (the thread) and payload.model_provider.
//   turn_context        payload.model, the model of the turns that follow.
//   token_usage_record  one per completed response: payload.response_id (the Responses API
//                       response id), payload.model, and payload.usage, that response's own
//                       usage. `turn_token_usage` and `thread_token_usage` beside it are running
//                       totals and are not read.
//   event_msg           with payload.type "token_count": payload.info.last_token_usage is the
//                       latest response's usage and info.total_token_usage the running total.
//                       Every response writes one right after its token_usage_record, so it is
//                       skipped there. A rollout from before token_usage_record existed has only
//                       these, and no response id: the row's id is then built from the line's
//                       timestamp and the running total, which is stable across a copy of the
//                       rollout and unique within a thread because the total only grows.
//                       A token_count written again with the same total is the same response.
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
const DEFAULT_PROVIDER = "openai";
const ROLLOUT = /^rollout-.+\.jsonl(?:\.zst)?$/;
const COMPRESSED = /\.zst$/;
const ROLLOUT_SUFFIX = /\.jsonl(?:\.zst)?$/;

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
}

function parseRow(
	context: Context,
	messageId: string,
	model: string | undefined,
	record: Record<string, unknown>,
	usage: Record<string, unknown>,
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

async function readRollout(path: string): Promise<string> {
	const raw = await readFile(path);
	return (COMPRESSED.test(path) ? zstdDecompressSync(raw) : raw).toString(
		"utf8",
	);
}

export const codexSource = {
	name: SOURCE,

	discover(): Promise<SourceHandle[]> {
		return discoverRollouts(join(codexHome(), "sessions"), listDirectory);
	},

	async read(handle: SourceHandle): Promise<NormalizedUsageRow[]> {
		const records = (await readRollout(handle.path))
			.split("\n")
			.map(parseRecord)
			.filter((record) => record !== undefined);
		const meta = asRecord(
			records.find((record) => record.type === "session_meta")?.payload,
		);
		const context: Context = {
			sessionId:
				text(meta?.id) ?? basename(handle.path).replace(ROLLOUT_SUFFIX, ""),
			provider: text(meta?.model_provider) ?? DEFAULT_PROVIDER,
		};

		const byMessageId = new Map<string, NormalizedUsageRow>();
		const keep = (row: NormalizedUsageRow | undefined) => {
			const seen = row && byMessageId.get(row.messageId);
			// Of a response written more than once, usage only grows as it streams: keep the fullest.
			if (row && (!seen || tokenTotal(row) > tokenTotal(seen))) {
				byMessageId.set(row.messageId, row);
			}
		};
		const totals = new Set<string>();
		let model: string | undefined;
		// Whether the last token_usage_record has not yet met its own token_count.
		let awaitingCount = false;
		for (const record of records) {
			const payload = asRecord(record.payload);
			if (!payload) continue;
			if (record.type === "turn_context") {
				model = text(payload.model) ?? model;
			} else if (record.type === "token_usage_record") {
				awaitingCount = true;
				const responseId = text(payload.response_id);
				const usage = asRecord(payload.usage);
				if (responseId && usage) {
					keep(
						parseRow(
							context,
							responseId,
							text(payload.model) ?? model,
							record,
							usage,
						),
					);
				}
			} else if (
				record.type === "event_msg" &&
				payload.type === "token_count"
			) {
				const paired = awaitingCount;
				awaitingCount = false;
				const info = asRecord(payload.info);
				const total = asRecord(info?.total_token_usage);
				const last = asRecord(info?.last_token_usage);
				if (!total || !last) continue;
				const key = totalKey(total);
				const repeat = paired || totals.has(key);
				totals.add(key);
				if (repeat) continue;
				keep(
					parseRow(
						context,
						`legacy:${text(record.timestamp)}:${key}`,
						model,
						record,
						last,
					),
				);
			}
		}
		return [...byMessageId.values()];
	},
} satisfies UsageSource;
