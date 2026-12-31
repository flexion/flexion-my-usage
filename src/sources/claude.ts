import type { Dirent } from "node:fs";
import { readdir } from "node:fs/promises";
import { homedir } from "node:os";
import { basename, join } from "node:path";
import { fileLines } from "./lines.js";
import { handleDiscoverError } from "./opencode.js";
import { stopReasonOf } from "./stop-reason.js";
import type {
	NormalizedUsageRow,
	SourceHandle,
	SourceReadOptions,
	UsageSource,
} from "./types.js";

// Claude Code adapter: reads the session transcripts Claude Code writes as JSON Lines, one file
// per session at <config dir>/projects/<project>/<session>.jsonl. The config dir is
// CLAUDE_CONFIG_DIR when set and non-empty (it replaces ~/.claude, as Claude Code itself does),
// otherwise ~/.claude.
//
// Each sub-agent a session starts writes its own conversation to
// <project>/<session>/subagents/agent-<id>.jsonl (a workflow's agents to
// <project>/<session>/subagents/workflows/<id>/agent-<id>.jsonl). Those files are read like
// session transcripts, and their responses belong to the session: the session id is the one on
// the sub-agent's own line, or the session folder's name when a line has none. Anything else under
// subagents/ (a workflow's journal, .json metadata) is not a transcript and is not read.
//
// An assistant response is a line with type "assistant", an ISO `timestamp`, and a `message`
// holding the API response's `id`, `model` and `usage` { input_tokens, output_tokens,
// cache_read_input_tokens, cache_creation_input_tokens }. A response with several content
// blocks is written as several lines sharing one `message.id`, so rows are de-duplicated by that
// id. Only those fields are read: `message.content` (the text) and everything else on a line
// is parsed past, never inspected or kept. The additions are skills, tools, duration and project
// (see below). Skills read only the shape of user lines and the name of a Skill tool call; tools
// read only the name of each tool_use block; duration reads only the timestamp of user lines; the
// project is the assistant line's `cwd`, a folder path, read as written and never looked inside.
//
// A transcript is read as a stream of lines (see lines.ts), one parsed and dropped before the next,
// so a file of any size is read in a fixed amount of memory.
//
// The provider is read off the model id (see providerFor): Bedrock and Vertex ids are priced under
// their own cloud's rule, anything else as Anthropic API usage.
//
// Skills: when the model calls the Skill tool, the response holds a tool_use block named "Skill"
// whose input.skill is the skill's name. Only that name is read - never the block's other input
// (`args`), a prompt, or any text. A response is "inside" a skill when it comes after a call in
// the same turn: the skill stays active until a person types the next prompt (a user line that is
// not a tool result and not Claude Code's own injected text, `isMeta` or tied to a tool call) or another skill is called.
// Lines marked `isSidechain` (a sub-agent's own conversation) neither end a turn nor start a
// skill, but their responses are inside whatever skill the turn is in. A sub-agent's own file is
// all sidechain lines, so a Skill call made there is not counted and its responses are outside
// any skill: that file says nothing of the turn it was started in.
//
// Tools: every tool_use block in a response is a tool call, and only its `name` is read (the id
// de-duplicates a call written on more than one line of the response). The block's `input` - the
// command, path or prompt the model sent - is never read, and no row carries it. Calls made by a
// sub-agent (`isSidechain`) count too: they are responses of their own.
//
// Stop reason: the response's `message.stop_reason`, kept when it is a short lowercase word (see
// stop-reason.js). A response written as several lines carries it on the last, with null before,
// so the reason is the latest line's that has one.
//
// Duration: a response's duration is the time from the latest user line before it (a prompt or a
// tool result) to the response's last line. Lines of any other type (system, progress,
// queue-operation, file-history-snapshot, ...) are ignored, with or without a timestamp, so they
// neither start nor shorten it. It is left off when there is no such user line, when either
// timestamp is unusable, or when the response is not later than it.
//
// Anthropic's usage buckets are already disjoint (input_tokens excludes both cache buckets), and
// thinking tokens are counted inside output_tokens, so `reasoning` stays 0 and the row is
// flagged `reasoningUnreported`: the 0 is "not split out", not "did not reason".

const SOURCE = "claude";
// The provider rule a row is priced under (pricing-match.ts keys its rules by these ids).
const PROVIDER_ANTHROPIC = "anthropic";
const PROVIDER_BEDROCK = "amazon-bedrock";
const PROVIDER_VERTEX = "google-vertex-anthropic";
// Bedrock model and inference-profile ids: an optional geo prefix (us. eu. apac. us-gov. ...),
// then anthropic.claude-..., e.g. us.anthropic.claude-sonnet-4-5-20250929-v1:0. The ids are
// priced as written, so the table's regional keys apply (see pricing-match.ts).
const BEDROCK_MODEL = /^(?:[a-z][a-z-]*\.)?anthropic\.claude-/;
// Vertex AI ids carry the version after an "@": claude-sonnet-4-5@20250929.
const VERTEX_MODEL = /^claude-[^@]+@/;
const TRANSCRIPT = /\.jsonl$/;
const SUBAGENTS = "subagents";
const WORKFLOWS = "workflows";
const AGENT_TRANSCRIPT = /^agent-.*\.jsonl$/;
// A sub-agent transcript's path, capturing the session folder it sits below.
const SUBAGENT_PATH =
	/([^\\/]+)[\\/]subagents[\\/](?:workflows[\\/][^\\/]+[\\/])?agent-[^\\/]*\.jsonl$/;

// Claude Code gives its own placeholder responses (no API call) this model name.
const SYNTHETIC_MODEL = "<synthetic>";

const SKILL_TOOL = "Skill";
const TOOL_RESULT = "tool_result";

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

/**
 * Claude Code can run against Bedrock or Vertex AI, and then the transcript's `model` is that
 * cloud's own id. Pricing it as "anthropic" would find no key, so the row would show as unpriced
 * with its tokens kept. Everything else stays on the Anthropic API rule.
 */
export function providerFor(model: string): string {
	if (BEDROCK_MODEL.test(model)) return PROVIDER_BEDROCK;
	if (VERTEX_MODEL.test(model)) return PROVIDER_VERTEX;
	return PROVIDER_ANTHROPIC;
}

// The epoch milliseconds of a line's `timestamp`, or undefined when it has none or cannot be read.
function timeOf(record: Record<string, unknown>): number | undefined {
	const raw = text(record.timestamp);
	if (!raw) return undefined;
	const ms = new Date(raw).getTime();
	return Number.isNaN(ms) ? undefined : ms;
}

function parseRecord(line: string): Record<string, unknown> | undefined {
	try {
		return asRecord(JSON.parse(line));
	} catch {
		return undefined;
	}
}

// A row from an assistant line already known to hold a message with an id.
function parseRow(
	record: Record<string, unknown>,
	message: Record<string, unknown>,
	messageId: string,
	sessionId: string,
): NormalizedUsageRow | undefined {
	const usage = asRecord(message.usage);
	const model = text(message.model);
	const rawTimestamp = text(record.timestamp);
	if (!usage || !model || !rawTimestamp) return undefined;
	if (model === SYNTHETIC_MODEL) return undefined;
	const timestamp = new Date(rawTimestamp);
	if (Number.isNaN(timestamp.getTime())) return undefined;

	const tokens: NormalizedUsageRow["tokens"] = {
		input: bucket(usage.input_tokens),
		output: bucket(usage.output_tokens),
		reasoning: 0,
		cacheRead: bucket(usage.cache_read_input_tokens),
		cacheWrite: bucket(usage.cache_creation_input_tokens),
	};
	const oneHour = Math.min(
		bucket(asRecord(usage.cache_creation)?.ephemeral_1h_input_tokens),
		tokens.cacheWrite,
	);
	if (oneHour > 0) tokens.cacheWrite1h = oneHour;
	// A response that reported no usage at all carries nothing to aggregate.
	if (
		tokens.input + tokens.output + tokens.cacheRead + tokens.cacheWrite ===
		0
	) {
		return undefined;
	}
	// The folder the line was written in: a path. Tools, skills and the stop reason are read from the
	// line elsewhere (in read); this is the only other thing parseRow takes beside usage.
	const cwd = text(record.cwd);
	return {
		source: SOURCE,
		provider: providerFor(model),
		model,
		timestamp,
		sessionId,
		messageId,
		...(cwd ? { project: cwd } : {}),
		reasoningUnreported: true,
		tokens,
	};
}

/** The Skill tool calls in a response's content: the call's id and the skill it named. */
function skillCalls(
	message: Record<string, unknown>,
): { id: string; skill: string }[] {
	if (!Array.isArray(message.content)) return [];
	const calls: { id: string; skill: string }[] = [];
	for (const block of message.content) {
		const call = asRecord(block);
		if (call?.type !== "tool_use" || call.name !== SKILL_TOOL) continue;
		const id = text(call.id);
		const skill = text(asRecord(call.input)?.skill);
		if (id && skill) calls.push({ id, skill });
	}
	return calls;
}

/** The tool calls in a response's content: the call's id and the name of the tool called. */
function toolCalls(
	message: Record<string, unknown>,
): { id: string; name: string }[] {
	if (!Array.isArray(message.content)) return [];
	const calls: { id: string; name: string }[] = [];
	for (const block of message.content) {
		const call = asRecord(block);
		if (call?.type !== "tool_use") continue;
		const id = text(call.id);
		const name = text(call.name);
		if (id && name) calls.push({ id, name });
	}
	return calls;
}

/**
 * Whether a user line starts a new turn: something a person typed, as a string or as blocks
 * other than tool results. Claude Code's own injected text (`isMeta`, e.g. a skill's body), a
 * line linked to a tool call (a non-empty `sourceToolUseID`, which Claude Code sets on text it
 * writes on a tool's behalf) and a sub-agent's prompt do not. The content is looked at for its
 * shape only, never read.
 */
function startsTurn(record: Record<string, unknown>): boolean {
	if (record.isSidechain === true || record.isMeta === true) return false;
	if (text(record.sourceToolUseID)) return false;
	const content = asRecord(record.message)?.content;
	if (typeof content === "string") return true;
	return (
		Array.isArray(content) &&
		content.some((block) => {
			const kind = asRecord(block);
			return kind !== undefined && kind.type !== TOOL_RESULT;
		})
	);
}

/** What the read keeps per response id while its lines stream past. */
interface Response {
	row: NormalizedUsageRow | undefined;
	/** The skill active when the response's first line was written. */
	skill: string | undefined;
	invocations: string[];
	/** The names of the tools the response called, one per call. */
	tools: string[];
	/** The stop reason of the latest line that had a usable one. */
	stopReason: string | undefined;
	/** When the user line just before the response's first line was written, if it says. */
	startedAt: number | undefined;
	/** When the response's latest usable line was written; meaningful once `row` is set. */
	endedAt: number;
}

// The directory listing the scan uses, a seam so a failure in one project is testable without
// depending on the OS or the calling user's permissions.
export type ListDirectory = (path: string) => Promise<Dirent[]>;

const listDirectory: ListDirectory = (path) =>
	readdir(path, { withFileTypes: true });

// One folder that vanished or cannot be read (a directory removed mid-scan, EACCES) is skipped
// like any other ignorable discovery error; it must not drop the other folders' transcripts.
async function listOrSkip(
	path: string,
	list: ListDirectory,
): Promise<Dirent[]> {
	try {
		return await list(path);
	} catch (error) {
		handleDiscoverError(error);
		return [];
	}
}

function handlesOf(
	dir: string,
	entries: Dirent[],
	name: RegExp,
): SourceHandle[] {
	return entries
		.filter((entry) => entry.isFile() && name.test(entry.name))
		.map((entry) => ({ source: SOURCE, path: join(dir, entry.name) }));
}

// The agent transcripts of one session: subagents/agent-*.jsonl and
// subagents/workflows/<id>/agent-*.jsonl.
async function subagentTranscripts(
	session: string,
	list: ListDirectory,
): Promise<SourceHandle[]> {
	const dir = join(session, SUBAGENTS);
	const entries = await listOrSkip(dir, list);
	const workflows = join(dir, WORKFLOWS);
	const runs = entries.some(
		(entry) => entry.isDirectory() && entry.name === WORKFLOWS,
	)
		? await listOrSkip(workflows, list)
		: [];
	const perRun = await Promise.all(
		runs
			.filter((run) => run.isDirectory())
			.map(async (run) => {
				const runDir = join(workflows, run.name);
				return handlesOf(
					runDir,
					await listOrSkip(runDir, list),
					AGENT_TRANSCRIPT,
				);
			}),
	);
	return [...handlesOf(dir, entries, AGENT_TRANSCRIPT), ...perRun.flat()];
}

export async function discoverTranscripts(
	projects: string,
	list: ListDirectory,
): Promise<SourceHandle[]> {
	const projectEntries = await listOrSkip(projects, list);
	const perProject = await Promise.all(
		projectEntries
			.filter((entry) => entry.isDirectory())
			.map(async (entry) => {
				const dir = join(projects, entry.name);
				const files = await listOrSkip(dir, list);
				const perSession = await Promise.all(
					files
						.filter((file) => file.isDirectory())
						.map((file) => subagentTranscripts(join(dir, file.name), list)),
				);
				return [...handlesOf(dir, files, TRANSCRIPT), ...perSession.flat()];
			}),
	);
	return perProject.flat();
}

// read() takes the chunk size a transcript is read in, so a test can force many chunks on a small
// file. Lives on this source's own type, like opencode's, not on the shared SourceReadOptions.
export interface ReadOptions extends SourceReadOptions {
	chunkSize?: number;
}

export const claudeSource = {
	name: SOURCE,

	discover(): Promise<SourceHandle[]> {
		return discoverTranscripts(join(configDir(), "projects"), listDirectory);
	},

	async read(
		handle: SourceHandle,
		options: ReadOptions = {},
	): Promise<NormalizedUsageRow[]> {
		const fileSession = basename(handle.path).replace(TRANSCRIPT, "");
		// A sub-agent's file is named for the agent; the session it belongs to is on its lines.
		const parentSession = SUBAGENT_PATH.exec(handle.path)?.[1];
		const byMessageId = new Map<string, Response>();
		const seenCalls = new Set<string>();
		const seenToolCalls = new Set<string>();
		let activeSkill: string | undefined;
		let lastUserAt: number | undefined;
		for await (const line of fileLines(handle.path, options)) {
			const record = parseRecord(line);
			if (!record) continue;
			if (record.type === "user") {
				lastUserAt = timeOf(record);
				if (startsTurn(record)) activeSkill = undefined;
				continue;
			}
			if (record.type !== "assistant") continue;
			const message = asRecord(record.message);
			const messageId = text(message?.id);
			if (!message || !messageId) continue;
			let response = byMessageId.get(messageId);
			if (!response) {
				response = {
					row: undefined,
					skill: activeSkill,
					invocations: [],
					tools: [],
					stopReason: undefined,
					startedAt: lastUserAt,
					endedAt: 0,
				};
				byMessageId.set(messageId, response);
			}
			response.stopReason =
				stopReasonOf(message.stop_reason) ?? response.stopReason;
			for (const call of toolCalls(message)) {
				if (seenToolCalls.has(call.id)) continue;
				seenToolCalls.add(call.id);
				response.tools.push(call.name);
			}
			if (record.isSidechain !== true) {
				for (const call of skillCalls(message)) {
					if (seenCalls.has(call.id)) continue;
					seenCalls.add(call.id);
					response.invocations.push(call.skill);
					activeSkill = call.skill;
				}
			}
			const sessionId =
				parentSession === undefined
					? fileSession
					: text(record.sessionId) || parentSession;
			const row = parseRow(record, message, messageId, sessionId);
			if (row) response.endedAt = row.timestamp.getTime();
			// Lines of one response share its id; usage only grows as the response streams, so the
			// line with the most output tokens is the finished one.
			if (
				row &&
				(!response.row || row.tokens.output > response.row.tokens.output)
			) {
				response.row = row;
			}
		}
		const rows: NormalizedUsageRow[] = [];
		for (const {
			row,
			skill,
			invocations,
			tools,
			stopReason,
			startedAt,
			endedAt,
		} of byMessageId.values()) {
			if (!row) continue;
			const durationMs = startedAt === undefined ? 0 : endedAt - startedAt;
			rows.push({
				...row,
				...(durationMs > 0 ? { durationMs } : {}),
				skillsReported: true,
				...(skill === undefined ? {} : { skill }),
				...(invocations.length === 0 ? {} : { skillInvocations: invocations }),
				toolsReported: true,
				...(tools.length === 0 ? {} : { toolCalls: tools }),
				...(stopReason === undefined ? {} : { stopReason }),
			});
		}
		return rows;
	},
} satisfies UsageSource;
