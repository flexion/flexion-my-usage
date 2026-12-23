import type { Dirent } from "node:fs";
import { readdir, readFile } from "node:fs/promises";
import { homedir } from "node:os";
import { basename, join } from "node:path";
import { handleDiscoverError } from "./opencode.js";
import type { NormalizedUsageRow, SourceHandle, UsageSource } from "./types.js";

// Claude Code adapter: reads the session transcripts Claude Code writes as JSON Lines, one file
// per session at <config dir>/projects/<project>/<session>.jsonl. The config dir is
// CLAUDE_CONFIG_DIR when set and non-empty (it replaces ~/.claude, as Claude Code itself does),
// otherwise ~/.claude.
//
// An assistant response is a line with type "assistant", an ISO `timestamp`, and a `message`
// holding the API response's `id`, `model` and `usage` { input_tokens, output_tokens,
// cache_read_input_tokens, cache_creation_input_tokens }. A response with several content
// blocks is written as several lines sharing one `message.id`, so rows are de-duplicated by that
// id. Only those fields are read: `message.content` (the text) and everything else on a line
// is parsed past, never inspected or kept.
//
// Anthropic's usage buckets are already disjoint (input_tokens excludes both cache buckets), and
// thinking tokens are counted inside output_tokens, so `reasoning` stays 0.

const SOURCE = "claude";
const PROVIDER = "anthropic";
const TRANSCRIPT = /\.jsonl$/;

// Claude Code gives its own placeholder responses (no API call) this model name.
const SYNTHETIC_MODEL = "<synthetic>";

function configDir(): string {
	return process.env.CLAUDE_CONFIG_DIR || join(homedir(), ".claude");
}

function asRecord(value: unknown): Record<string, unknown> | undefined {
	return typeof value === "object" && value !== null
		? (value as Record<string, unknown>)
		: undefined;
}

function text(value: unknown): string | undefined {
	return typeof value === "string" ? value : undefined;
}

// A usable bucket is a finite, positive number; anything else counts as 0.
function bucket(value: unknown): number {
	return typeof value === "number" && Number.isFinite(value) && value > 0
		? value
		: 0;
}

function parseLine(
	line: string,
	sessionId: string,
): NormalizedUsageRow | undefined {
	let parsed: unknown;
	try {
		parsed = JSON.parse(line);
	} catch {
		return undefined;
	}
	const record = asRecord(parsed);
	if (record?.type !== "assistant") return undefined;
	const message = asRecord(record.message);
	if (!message) return undefined;
	const usage = asRecord(message.usage);
	const messageId = text(message.id);
	const model = text(message.model);
	const rawTimestamp = text(record.timestamp);
	if (!usage || !messageId || !model || !rawTimestamp) return undefined;
	if (model === SYNTHETIC_MODEL) return undefined;
	const timestamp = new Date(rawTimestamp);
	if (Number.isNaN(timestamp.getTime())) return undefined;

	const tokens = {
		input: bucket(usage.input_tokens),
		output: bucket(usage.output_tokens),
		reasoning: 0,
		cacheRead: bucket(usage.cache_read_input_tokens),
		cacheWrite: bucket(usage.cache_creation_input_tokens),
	};
	// A response that reported no usage at all carries nothing to aggregate.
	if (
		tokens.input + tokens.output + tokens.cacheRead + tokens.cacheWrite ===
		0
	) {
		return undefined;
	}
	return {
		source: SOURCE,
		provider: PROVIDER,
		model,
		timestamp,
		sessionId,
		messageId,
		tokens,
	};
}

// The directory listing the scan uses, a seam so a failure in one project is testable without
// depending on the OS or the calling user's permissions.
export type ListDirectory = (path: string) => Promise<Dirent[]>;

const listDirectory: ListDirectory = (path) =>
	readdir(path, { withFileTypes: true });

// One project that vanished or cannot be read (a directory removed mid-scan, EACCES) is skipped
// like any other ignorable discovery error; it must not drop the other projects' transcripts.
export async function discoverTranscripts(
	projects: string,
	list: ListDirectory,
): Promise<SourceHandle[]> {
	try {
		const projectEntries = await list(projects);
		const perProject = await Promise.all(
			projectEntries
				.filter((entry) => entry.isDirectory())
				.map(async (entry) => {
					const dir = join(projects, entry.name);
					try {
						const files = await list(dir);
						return files
							.filter((file) => file.isFile() && TRANSCRIPT.test(file.name))
							.map((file) => ({ source: SOURCE, path: join(dir, file.name) }));
					} catch (error) {
						return handleDiscoverError(error);
					}
				}),
		);
		return perProject.flat();
	} catch (error) {
		return handleDiscoverError(error);
	}
}

export const claudeSource = {
	name: SOURCE,

	discover(): Promise<SourceHandle[]> {
		return discoverTranscripts(join(configDir(), "projects"), listDirectory);
	},

	async read(handle: SourceHandle): Promise<NormalizedUsageRow[]> {
		const sessionId = basename(handle.path).replace(TRANSCRIPT, "");
		const byMessageId = new Map<string, NormalizedUsageRow>();
		for (const line of (await readFile(handle.path, "utf8")).split("\n")) {
			const row = parseLine(line, sessionId);
			if (!row) continue;
			// Lines of one response share its id; usage only grows as the response streams, so the
			// line with the most output tokens is the finished one.
			const seen = byMessageId.get(row.messageId);
			if (!seen || row.tokens.output > seen.tokens.output) {
				byMessageId.set(row.messageId, row);
			}
		}
		return [...byMessageId.values()];
	},
} satisfies UsageSource;
