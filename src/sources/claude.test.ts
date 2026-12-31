import { mkdir, readdir, stat, writeFile } from "node:fs/promises";
import { homedir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { afterEach, describe, expect, it, vi } from "vitest";
import { makeFixtureDir } from "../__tests__/test-fixture-root.js";
import { type CliDeps, EXIT_OK, runCli } from "../cli.js";
import {
	fakeFetch,
	LITELLM_FIXTURE,
	useTempCacheDirs,
} from "../pricing.fixtures.js";
import { price } from "../pricing.js";
import type { StaticFile } from "../server.js";
import {
	claudeSource,
	discoverTranscripts,
	type ListDirectory,
} from "./claude.js";
import { combineSources } from "./combine.js";
import { dedupeRows } from "./dedupe.js";

// Fixtures are small transcripts written into a throwaway directory. The tests point
// CLAUDE_CONFIG_DIR / HOME at that directory, so nothing here ever reads the real ~/.claude.
//
// Line shape (Claude Code's session transcript, one JSON object per line): an assistant
// response has type "assistant", a top-level ISO `timestamp`, and a `message` carrying the API
// response's `id`, `model`, `content` (the text, which the reader must never look at) and
// `usage`. A response with several content blocks is written as several lines that share the
// same `message.id`.

const fixtureDir = makeFixtureDir(
	fileURLToPath(
		new URL(
			"../../node_modules/.cache/my-usage-tests/claude/",
			import.meta.url,
		),
	),
);

const newCacheDir = useTempCacheDirs();

afterEach(() => {
	vi.unstubAllEnvs();
});

async function isolatedHome(): Promise<string> {
	const home = await fixtureDir();
	// Every home lookup points at the sandbox, and an ambient CLAUDE_CONFIG_DIR on the
	// developer's or CI's machine must not leak in.
	vi.stubEnv("HOME", home);
	vi.stubEnv("USERPROFILE", home);
	vi.stubEnv("CLAUDE_CONFIG_DIR", undefined);
	return home;
}

interface LineOptions {
	id?: string;
	model?: string;
	timestamp?: string;
	usage?: Record<string, unknown>;
	/** Content blocks, instead of the single text block. */
	content?: unknown;
	/** Extra top-level fields on the line, e.g. isSidechain. */
	top?: Record<string, unknown>;
	/** The message's `stop_reason`, as written (null, a string, or anything); left off when not given. */
	stopReason?: unknown;
}

function assistantLine(options: LineOptions = {}): string {
	return JSON.stringify({
		type: "assistant",
		sessionId: "ignored-in-favor-of-the-file-name",
		timestamp: options.timestamp ?? "2026-03-04T05:06:07.000Z",
		...options.top,
		message: {
			id: options.id ?? "msg_1",
			type: "message",
			role: "assistant",
			model: options.model ?? "claude-opus-4-5-20251101",
			content: options.content ?? [
				{ type: "text", text: "SECRET MESSAGE TEXT" },
			],
			usage: options.usage ?? {
				input_tokens: 10,
				output_tokens: 20,
				cache_read_input_tokens: 30,
				cache_creation_input_tokens: 40,
			},
			...("stopReason" in options ? { stop_reason: options.stopReason } : {}),
		},
	});
}

/** A Skill tool_use block, as Claude Code records the call. `args` is never read. */
function skillUse(skill: unknown, id = `toolu_${String(skill)}`): unknown {
	return {
		type: "tool_use",
		id,
		name: "Skill",
		input: { skill, args: "SECRET SKILL ARGS" },
	};
}

/** A user line: a prompt typed by a person, a tool result, or injected skill text. */
function userLine(content: unknown, top: Record<string, unknown> = {}): string {
	return JSON.stringify({
		type: "user",
		timestamp: "2026-03-04T05:06:06.000Z",
		...top,
		message: { role: "user", content },
	});
}

/** A tool_use block, as Claude Code records a call. `input` holds what the model sent: never read. */
function toolUse(
	name: unknown,
	id: unknown = `toolu_${String(name)}`,
): unknown {
	return {
		type: "tool_use",
		id,
		name,
		input: { command: "SECRET TOOL INPUT", file_path: "/SECRET/PATH" },
	};
}

const TOOL_RESULT = [{ type: "tool_result", tool_use_id: "toolu_x" }];

async function writeTranscript(
	configDir: string,
	project: string,
	session: string,
	lines: string[],
): Promise<string> {
	const dir = join(configDir, "projects", project);
	await mkdir(dir, { recursive: true });
	const path = join(dir, `${session}.jsonl`);
	await writeFile(path, `${lines.join("\n")}\n`);
	return path;
}

// A sub-agent transcript, as Claude Code writes it below its parent session:
// projects/<project>/<session>/subagents/[workflows/<id>/]<file>. Its lines are the sub-agent's
// own conversation, marked isSidechain, and say which session they belong to.
async function writeSubagent(
	configDir: string,
	project: string,
	session: string,
	file: string,
	lines: string[],
	workflow?: string,
): Promise<string> {
	const dir = join(
		configDir,
		"projects",
		project,
		session,
		"subagents",
		...(workflow === undefined ? [] : ["workflows", workflow]),
	);
	await mkdir(dir, { recursive: true });
	const path = join(dir, file);
	await writeFile(path, `${lines.join("\n")}\n`);
	return path;
}

// One response of a sub-agent: a sidechain line carrying its parent session's id.
function subagentLine(session: string, options: LineOptions = {}): string {
	return assistantLine({
		...options,
		top: { isSidechain: true, sessionId: session, ...options.top },
	});
}

// Reads one transcript made of `lines` through the public discover() -> read() path.
async function readLines(lines: string[]) {
	const home = await isolatedHome();
	vi.stubEnv("CLAUDE_CONFIG_DIR", home);
	await writeTranscript(home, "-proj", "sess-1", lines);
	const handles = await claudeSource.discover();
	const [handle] = handles;
	if (!handle) throw new Error("expected one handle");
	return claudeSource.read(handle);
}

describe("claudeSource.discover", () => {
	it("returns no handles when the config directory has no projects", async () => {
		const home = await isolatedHome();
		vi.stubEnv("CLAUDE_CONFIG_DIR", join(home, "absent"));

		expect(await claudeSource.discover()).toEqual([]);
	});

	it("finds every projects/<project>/<session>.jsonl, and nothing else at that depth or in a session folder outside subagents/", async () => {
		const home = await isolatedHome();
		vi.stubEnv("CLAUDE_CONFIG_DIR", home);
		const a = await writeTranscript(home, "-proj-a", "one", []);
		const b = await writeTranscript(home, "-proj-a", "two", []);
		const c = await writeTranscript(home, "-proj-b", "three", []);
		// Decoys: wrong extension, a loose file in projects/, a transcript-looking file in a
		// session folder but outside subagents/, and a directory named like a transcript.
		await writeFile(join(home, "projects", "-proj-a", "notes.txt"), "");
		await writeFile(join(home, "projects", "loose.jsonl"), "");
		await mkdir(join(home, "projects", "-proj-a", "one", "tool-results"), {
			recursive: true,
		});
		await writeFile(
			join(home, "projects", "-proj-a", "one", "agent-stray.jsonl"),
			"",
		);
		await writeFile(
			join(home, "projects", "-proj-a", "one", "tool-results", "agent-x.jsonl"),
			"",
		);
		await mkdir(join(home, "projects", "-proj-b", "dir.jsonl"));

		const handles = await claudeSource.discover();

		expect(handles.map((h) => h.path).sort()).toEqual([a, b, c].sort());
		expect(handles.every((h) => h.source === claudeSource.name)).toBe(true);
	});

	it("finds a session's sub-agent transcripts, under subagents/ and under subagents/workflows/<id>/, and one whose session folder has no <session>.jsonl beside it", async () => {
		const home = await isolatedHome();
		vi.stubEnv("CLAUDE_CONFIG_DIR", home);
		const session = await writeTranscript(home, "-proj-a", "one", []);
		const direct = await writeSubagent(
			home,
			"-proj-a",
			"one",
			"agent-a1.jsonl",
			[],
		);
		const wf1 = await writeSubagent(
			home,
			"-proj-a",
			"one",
			"agent-b2.jsonl",
			[],
			"wf-1",
		);
		const wf2 = await writeSubagent(
			home,
			"-proj-a",
			"one",
			"agent-c3.jsonl",
			[],
			"wf-2",
		);
		// No -proj-b/two.jsonl is written: the sub-agent file is found by listing the session
		// folder, so it does not depend on its parent transcript being there.
		const other = await writeSubagent(
			home,
			"-proj-b",
			"two",
			"agent-d4.jsonl",
			[],
		);

		const handles = await claudeSource.discover();

		expect(handles.map((h) => h.path).sort()).toEqual(
			[session, direct, wf1, wf2, other].sort(),
		);
		expect(handles.every((h) => h.source === claudeSource.name)).toBe(true);
	});

	it("does not read a workflow's journal, metadata .json files or any other file under subagents/ that is not an agent transcript", async () => {
		const home = await isolatedHome();
		vi.stubEnv("CLAUDE_CONFIG_DIR", home);
		const session = await writeTranscript(home, "-proj-a", "one", []);
		const agent = await writeSubagent(
			home,
			"-proj-a",
			"one",
			"agent-a1.jsonl",
			[],
		);
		const wfAgent = await writeSubagent(
			home,
			"-proj-a",
			"one",
			"agent-b2.jsonl",
			[],
			"wf-1",
		);
		await writeSubagent(home, "-proj-a", "one", "agent-a1.meta.json", []);
		await writeSubagent(home, "-proj-a", "one", "journal.jsonl", []);
		await writeSubagent(home, "-proj-a", "one", "notes.jsonl", []);
		await writeSubagent(home, "-proj-a", "one", "journal.jsonl", [], "wf-1");
		await writeSubagent(home, "-proj-a", "one", "notes.jsonl", [], "wf-1");
		await writeSubagent(
			home,
			"-proj-a",
			"one",
			"agent-b2.meta.json",
			[],
			"wf-1",
		);
		await writeSubagent(home, "-proj-a", "one", "state.json", [], "wf-1");
		await mkdir(
			join(home, "projects", "-proj-a", "one", "subagents", "agent-dir.jsonl"),
		);

		const handles = await claudeSource.discover();

		expect(handles.map((h) => h.path).sort()).toEqual(
			[session, agent, wfAgent].sort(),
		);
	});

	it("falls back to ~/.claude when CLAUDE_CONFIG_DIR is unset", async () => {
		const home = await isolatedHome();
		const path = await writeTranscript(join(home, ".claude"), "-p", "s", []);

		expect(homedir()).toBe(home);
		expect(await claudeSource.discover()).toEqual([{ source: "claude", path }]);
	});

	it("treats an empty CLAUDE_CONFIG_DIR as unset", async () => {
		const home = await isolatedHome();
		const path = await writeTranscript(join(home, ".claude"), "-p", "s", []);
		vi.stubEnv("CLAUDE_CONFIG_DIR", "");

		expect(await claudeSource.discover()).toEqual([{ source: "claude", path }]);
	});

	it("uses CLAUDE_CONFIG_DIR instead of ~/.claude when set", async () => {
		const home = await isolatedHome();
		await writeTranscript(join(home, ".claude"), "-p", "from-home", []);
		const custom = join(home, "custom-config");
		const path = await writeTranscript(custom, "-p", "from-custom", []);
		vi.stubEnv("CLAUDE_CONFIG_DIR", custom);

		expect(await claudeSource.discover()).toEqual([{ source: "claude", path }]);
	});
});

describe("discoverTranscripts", () => {
	const failing =
		(code: string, bad: string) =>
		(path: string): ReturnType<ListDirectory> => {
			if (path.endsWith(bad)) {
				return Promise.reject(Object.assign(new Error(code), { code }));
			}
			return readdir(path, { withFileTypes: true });
		};

	it("keeps the other projects' transcripts when one project cannot be listed", async () => {
		const home = await isolatedHome();
		const a = await writeTranscript(home, "-proj-a", "one", []);
		await writeTranscript(home, "-proj-bad", "lost", []);
		const c = await writeTranscript(home, "-proj-c", "three", []);

		const handles = await discoverTranscripts(
			join(home, "projects"),
			failing("EACCES", "-proj-bad"),
		);

		expect(handles.map((h) => h.path).sort()).toEqual([a, c].sort());
	});

	it("skips a subagents folder that cannot be listed and still returns the session transcript and the other sessions' sub-agent transcripts", async () => {
		const home = await isolatedHome();
		const session = await writeTranscript(home, "-proj-a", "one", []);
		await writeSubagent(home, "-proj-a", "one", "agent-lost.jsonl", []);
		const other = await writeTranscript(home, "-proj-b", "two", []);
		const otherAgent = await writeSubagent(
			home,
			"-proj-b",
			"two",
			"agent-kept.jsonl",
			[],
		);

		const handles = await discoverTranscripts(
			join(home, "projects"),
			failing("EACCES", join("one", "subagents")),
		);

		expect(handles.map((h) => h.path).sort()).toEqual(
			[session, other, otherAgent].sort(),
		);
	});

	it("skips a workflows folder that cannot be listed and still returns the session and its direct sub-agent transcripts", async () => {
		const home = await isolatedHome();
		const session = await writeTranscript(home, "-proj-a", "one", []);
		const direct = await writeSubagent(
			home,
			"-proj-a",
			"one",
			"agent-a1.jsonl",
			[],
		);
		await writeSubagent(home, "-proj-a", "one", "agent-b2.jsonl", [], "wf-1");

		const handles = await discoverTranscripts(
			join(home, "projects"),
			failing("EACCES", "workflows"),
		);

		expect(handles.map((h) => h.path).sort()).toEqual([session, direct].sort());
	});

	it("skips one workflow run's folder that cannot be listed and still returns the other run's agent transcripts and the session's", async () => {
		const home = await isolatedHome();
		const session = await writeTranscript(home, "-proj-a", "one", []);
		const direct = await writeSubagent(
			home,
			"-proj-a",
			"one",
			"agent-a1.jsonl",
			[],
		);
		await writeSubagent(
			home,
			"-proj-a",
			"one",
			"agent-lost.jsonl",
			[],
			"wf-bad",
		);
		const kept = await writeSubagent(
			home,
			"-proj-a",
			"one",
			"agent-b2.jsonl",
			[],
			"wf-ok",
		);

		const handles = await discoverTranscripts(
			join(home, "projects"),
			failing("EACCES", "wf-bad"),
		);

		expect(handles.map((h) => h.path).sort()).toEqual(
			[session, direct, kept].sort(),
		);
	});

	it("still surfaces an unexpected error from a subagents folder", async () => {
		const home = await isolatedHome();
		await writeTranscript(home, "-proj-a", "one", []);
		await writeSubagent(home, "-proj-a", "one", "agent-a1.jsonl", []);

		await expect(
			discoverTranscripts(join(home, "projects"), failing("EIO", "subagents")),
		).rejects.toThrow(/EIO/);
	});

	it("still surfaces an unexpected error from one project", async () => {
		const home = await isolatedHome();
		await writeTranscript(home, "-proj-bad", "lost", []);

		await expect(
			discoverTranscripts(join(home, "projects"), failing("EIO", "-proj-bad")),
		).rejects.toThrow(/EIO/);
	});
});

describe("claudeSource.read", () => {
	it("normalizes one assistant response", async () => {
		const rows = await readLines([assistantLine()]);

		expect(rows).toEqual([
			{
				source: "claude",
				provider: "anthropic",
				model: "claude-opus-4-5-20251101",
				timestamp: new Date("2026-03-04T05:06:07.000Z"),
				sessionId: "sess-1",
				messageId: "msg_1",
				// Thinking tokens are inside output_tokens: no reasoning split to report.
				reasoningUnreported: true,
				// Claude Code transcripts record which skills ran: a response with none is "no skill".
				skillsReported: true,
				// ...and which tools were called: a response with none is "no tool", not "unknown".
				toolsReported: true,
				tokens: {
					input: 10,
					output: 20,
					reasoning: 0,
					cacheRead: 30,
					cacheWrite: 40,
				},
			},
		]);
	});

	describe("project", () => {
		const projectsOf = async (lines: string[]) =>
			(await readLines(lines)).map((row) => [row.messageId, row.project]);

		it("is the working directory the response's line was written in", async () => {
			expect(
				await projectsOf([
					assistantLine({ id: "a", top: { cwd: "/work/app" } }),
					assistantLine({ id: "b", top: { cwd: "/work/other" } }),
				]),
			).toEqual([
				["a", "/work/app"],
				["b", "/work/other"],
			]);
		});

		it("comes from the line that holds the finished response", async () => {
			expect(
				await projectsOf([
					assistantLine({
						top: { cwd: "/work/early" },
						usage: { input_tokens: 1, output_tokens: 1 },
					}),
					assistantLine({
						top: { cwd: "/work/late" },
						usage: { input_tokens: 1, output_tokens: 9 },
					}),
				]),
			).toEqual([["msg_1", "/work/late"]]);
		});

		it.each([
			["is missing", {}],
			["is empty", { cwd: "" }],
			["is not text", { cwd: 42 }],
		])("is absent when the line's cwd %s", async (_name, top) => {
			const [row] = await readLines([assistantLine({ top })]);
			expect(row).not.toHaveProperty("project");
		});
	});

	it("never carries message text into a row", async () => {
		const rows = await readLines([assistantLine()]);

		expect(JSON.stringify(rows)).not.toContain("SECRET");
	});

	it("counts a response written on several lines once", async () => {
		const rows = await readLines([
			assistantLine({ id: "msg_dup" }),
			assistantLine({ id: "msg_dup" }),
			assistantLine({ id: "msg_dup" }),
			assistantLine({ id: "msg_other" }),
		]);

		expect(rows.map((row) => row.messageId).sort()).toEqual([
			"msg_dup",
			"msg_other",
		]);
		expect(rows.find((row) => row.messageId === "msg_dup")?.tokens.output).toBe(
			20,
		);
	});

	it("keeps the fullest usage when a duplicated id reports growing output", async () => {
		const usage = (output: number) => ({
			input_tokens: 1,
			output_tokens: output,
		});
		const rows = await readLines([
			assistantLine({ id: "m", usage: usage(5) }),
			assistantLine({ id: "m", usage: usage(90) }),
			assistantLine({ id: "m", usage: usage(40) }),
		]);

		expect(rows).toHaveLength(1);
		expect(rows[0]?.tokens.output).toBe(90);
	});

	it("skips a malformed line and still reads the others", async () => {
		const rows = await readLines([
			assistantLine({ id: "before" }),
			'{"type":"assistant","message":{"id":"cut-off',
			assistantLine({ id: "after" }),
		]);

		expect(rows.map((row) => row.messageId).sort()).toEqual([
			"after",
			"before",
		]);
	});

	it("ignores blank lines and a JSON null", async () => {
		const rows = await readLines(["", "null", assistantLine(), "   "]);

		expect(rows).toHaveLength(1);
	});

	it("ignores lines that are not assistant responses with usage", async () => {
		const rows = await readLines([
			JSON.stringify({
				type: "user",
				timestamp: "2026-03-04T05:06:07.000Z",
				message: { id: "u", role: "user", content: "hi" },
			}),
			JSON.stringify({
				...JSON.parse(assistantLine({ id: "s" })),
				type: "summary",
			}),
			JSON.stringify({ type: "assistant" }),
			JSON.stringify({
				type: "assistant",
				timestamp: "2026-03-04T05:06:07.000Z",
				message: { id: "no-usage", model: "claude-opus-4-5" },
			}),
			assistantLine({ id: "kept" }),
		]);

		expect(rows.map((row) => row.messageId)).toEqual(["kept"]);
	});

	it("skips responses missing an id, a model or a usable timestamp", async () => {
		const line = JSON.parse(assistantLine({ id: "x" })) as {
			timestamp?: unknown;
			message: { id?: unknown; model?: unknown };
		};
		const without = (change: (l: typeof line) => void): string => {
			const copy = structuredClone(line);
			change(copy);
			return JSON.stringify(copy);
		};
		const rows = await readLines([
			without((l) => {
				l.message.id = undefined;
			}),
			without((l) => {
				l.message.id = "";
			}),
			without((l) => {
				l.message.model = undefined;
			}),
			without((l) => {
				l.timestamp = undefined;
			}),
			without((l) => {
				l.timestamp = "not a date";
			}),
			without((l) => {
				l.timestamp = 1772600767000;
			}),
			assistantLine({ id: "kept" }),
		]);

		expect(rows.map((row) => row.messageId)).toEqual(["kept"]);
	});

	it("skips synthetic responses and responses with no usage at all", async () => {
		const rows = await readLines([
			assistantLine({ id: "syn", model: "<synthetic>" }),
			assistantLine({
				id: "zero",
				usage: {
					input_tokens: 0,
					output_tokens: 0,
					cache_read_input_tokens: 0,
					cache_creation_input_tokens: 0,
				},
			}),
			assistantLine({ id: "empty", usage: {} }),
			assistantLine({ id: "kept" }),
		]);

		expect(rows.map((row) => row.messageId)).toEqual(["kept"]);
	});

	it("turns missing, negative and non-numeric buckets into 0", async () => {
		const rows = await readLines([
			assistantLine({
				usage: {
					input_tokens: -5,
					output_tokens: "12",
					cache_read_input_tokens: null,
					cache_creation_input_tokens: 7,
				},
			}),
			assistantLine({ id: "missing", usage: { input_tokens: 3 } }),
		]);

		expect(rows.find((row) => row.messageId === "msg_1")?.tokens).toEqual({
			input: 0,
			output: 0,
			reasoning: 0,
			cacheRead: 0,
			cacheWrite: 7,
		});
		expect(rows.find((row) => row.messageId === "missing")?.tokens).toEqual({
			input: 3,
			output: 0,
			reasoning: 0,
			cacheRead: 0,
			cacheWrite: 0,
		});
	});

	it("reads how many of a response's cache-write tokens were 1-hour writes from cache_creation", async () => {
		const [row] = await readLines([
			assistantLine({
				usage: {
					input_tokens: 10,
					output_tokens: 20,
					cache_read_input_tokens: 30,
					cache_creation_input_tokens: 1000,
					cache_creation: {
						ephemeral_5m_input_tokens: 400,
						ephemeral_1h_input_tokens: 600,
					},
				},
			}),
		]);

		expect(row?.tokens).toEqual({
			input: 10,
			output: 20,
			reasoning: 0,
			cacheRead: 30,
			cacheWrite: 1000,
			cacheWrite1h: 600,
		});
	});

	it("caps the 1-hour count at the cache-write total, and reads a missing, negative or non-numeric one as 0", async () => {
		const usage = (cacheCreation: unknown) => ({
			input_tokens: 1,
			cache_creation_input_tokens: 1000,
			cache_creation: cacheCreation,
		});
		const rows = await readLines([
			assistantLine({
				id: "above",
				usage: usage({ ephemeral_1h_input_tokens: 5000 }),
			}),
			assistantLine({
				id: "negative",
				usage: usage({ ephemeral_1h_input_tokens: -3 }),
			}),
			assistantLine({
				id: "text",
				usage: usage({ ephemeral_1h_input_tokens: "600" }),
			}),
			assistantLine({
				id: "only5m",
				usage: usage({ ephemeral_5m_input_tokens: 1000 }),
			}),
			assistantLine({ id: "notObject", usage: usage("oops") }),
			assistantLine({
				id: "noTotal",
				usage: {
					input_tokens: 1,
					cache_creation: { ephemeral_1h_input_tokens: 600 },
				},
			}),
			assistantLine({ id: "noObject", usage: usage(undefined) }),
		]);
		const ids = [
			"above",
			"negative",
			"text",
			"only5m",
			"notObject",
			"noTotal",
			"noObject",
		];
		// A bad 1-hour count never costs the response itself: every one is read.
		expect(rows.map((row) => row.messageId).sort()).toEqual([...ids].sort());
		const oneHour = (id: string) =>
			rows.find((row) => row.messageId === id)?.tokens.cacheWrite1h ?? 0;

		expect(oneHour("above")).toBe(1000);
		for (const id of ids.slice(1)) expect(oneHour(id)).toBe(0);
		// The cache-write total itself is unchanged by any of it (noTotal reported none).
		for (const id of ids) {
			const expected = id === "noTotal" ? 0 : 1000;
			expect(rows.find((row) => row.messageId === id)?.tokens.cacheWrite).toBe(
				expected,
			);
		}
	});

	it("keeps the 1-hour cache-write count of the copy de-duplication keeps", async () => {
		const home = await isolatedHome();
		vi.stubEnv("CLAUDE_CONFIG_DIR", home);
		const usage = (output: number, oneHour: number) => ({
			input_tokens: 1,
			output_tokens: output,
			cache_creation_input_tokens: 1000,
			cache_creation: { ephemeral_1h_input_tokens: oneHour },
		});
		// The copy in "resumed" has more output, so it is the one de-duplication keeps.
		await writeTranscript(home, "-proj", "original", [
			assistantLine({ id: "grew", usage: usage(5, 100) }),
		]);
		await writeTranscript(home, "-proj", "resumed", [
			assistantLine({ id: "grew", usage: usage(50, 900) }),
		]);

		const handles = await claudeSource.discover();
		expect(handles).toHaveLength(2);
		const read = await Promise.all(
			handles.map((handle) => claudeSource.read(handle)),
		);
		const kept = dedupeRows(read.flat());

		expect(read.flat()).toHaveLength(2);
		expect(kept).toHaveLength(1);
		expect(kept[0]?.tokens.cacheWrite1h).toBe(900);
	});

	it("turns a bucket JSON.parse reads as infinity into 0", async () => {
		// JSON.stringify cannot write 1e999, so the raw line is edited after the fact.
		const raw = assistantLine().replace(
			'"output_tokens":20',
			'"output_tokens":1e999',
		);
		expect(raw).toContain("1e999");

		const rows = await readLines([raw]);

		expect(rows[0]?.tokens.output).toBe(0);
		expect(rows[0]?.tokens.input).toBe(10);
	});

	it("rejects when the transcript cannot be read", async () => {
		const home = await isolatedHome();

		await expect(
			claudeSource.read({
				source: "claude",
				path: join(home, "missing.jsonl"),
			}),
		).rejects.toThrow(/ENOENT/);
	});
});

describe("claudeSource.read: streamed transcripts", () => {
	// A transcript is read a chunk at a time, so a line or a character can be cut by a chunk
	// boundary, and a line too long to hold is passed over like one that is not JSON. The chunk
	// size is the second argument of read(), so a test can force many chunks on a small file.
	const at = (time: string) => `2026-03-04T10:${time}Z`;
	const MAX_LINE_BYTES = 64 * 1024 * 1024;

	async function pathOf(lines: string[]): Promise<string> {
		const home = await isolatedHome();
		return writeTranscript(home, "-proj", "sess-1", lines);
	}

	it("gives the one row of a response written on three lines, read in 16-byte chunks", async () => {
		const lines = [
			userLine("go", { timestamp: at("00:00.000") }),
			assistantLine({
				id: "a",
				timestamp: at("00:01.000"),
				usage: { input_tokens: 10, output_tokens: 5 },
				content: [toolUse("Read", "toolu_1")],
			}),
			assistantLine({
				id: "a",
				timestamp: at("00:02.500"),
				usage: { input_tokens: 10, output_tokens: 12 },
				content: [toolUse("Bash", "toolu_2")],
			}),
			assistantLine({
				id: "a",
				timestamp: at("00:04.000"),
				usage: { input_tokens: 10, output_tokens: 20 },
			}),
		];
		const path = await pathOf(lines);
		const handle = { source: "claude", path };

		const chunked = await claudeSource.read(handle, { chunkSize: 16 });

		expect(chunked).toHaveLength(1);
		expect(chunked[0]).toMatchObject({
			messageId: "a",
			tokens: { input: 10, output: 20 },
			toolCalls: ["Read", "Bash"],
			durationMs: 4_000,
		});
		expect(chunked).toEqual(await claudeSource.read(handle));
	});

	it("reads a multi-byte character cut by a chunk boundary", async () => {
		// About 72 KB of 2-, 3- and 4-byte characters in each of three fields, so the transcript
		// spans several 64 KiB reads and one of them ends inside a character.
		const text = "é€😀".repeat(8000);
		const lines = [
			userLine(text, { timestamp: at("00:00.000") }),
			assistantLine({
				id: "a",
				timestamp: at("00:01.000"),
				content: [{ type: "text", text }],
				top: { cwd: `/work/${text}` },
			}),
		];
		const path = await pathOf(lines);

		const rows = await claudeSource.read({ source: "claude", path });

		expect(rows).toHaveLength(1);
		expect(rows[0]?.project).toBe(`/work/${text}`);
	});

	it("passes over a line longer than 64 MiB like one that is not JSON, and reads the rest", async () => {
		const path = await pathOf([
			assistantLine({ id: "before", timestamp: at("00:01.000") }),
			assistantLine({
				id: "huge",
				timestamp: at("00:02.000"),
				content: [{ type: "text", text: "x".repeat(MAX_LINE_BYTES + 1) }],
			}),
			"not json",
			assistantLine({ id: "after", timestamp: at("00:03.000") }),
		]);

		const rows = await claudeSource.read({ source: "claude", path });

		expect(rows.map((row) => row.messageId)).toEqual(["before", "after"]);
	});
});

describe("claudeSource.read: sub-agent transcripts", () => {
	// Writes a session and one sub-agent file, discovers, and reads the sub-agent's handle.
	async function readSubagent(
		lines: string[],
		workflow?: string,
	): Promise<Awaited<ReturnType<typeof claudeSource.read>>> {
		const home = await isolatedHome();
		vi.stubEnv("CLAUDE_CONFIG_DIR", home);
		await writeTranscript(home, "-proj", "sess-parent", []);
		const path = await writeSubagent(
			home,
			"-proj",
			"sess-parent",
			"agent-a1.jsonl",
			lines,
			workflow,
		);
		const handle = (await claudeSource.discover()).find((h) => h.path === path);
		if (!handle) throw new Error("expected the sub-agent transcript's handle");
		return claudeSource.read(handle);
	}

	it("gives a sub-agent's responses the parent session's id, not the agent file's name, and the line's cwd as the project", async () => {
		const rows = await readSubagent([
			subagentLine("sess-parent", {
				id: "msg_s1",
				top: { cwd: "/work/the-project" },
			}),
		]);

		expect(rows).toHaveLength(1);
		expect(rows[0]).toMatchObject({
			source: "claude",
			sessionId: "sess-parent",
			project: "/work/the-project",
			messageId: "msg_s1",
			tokens: { input: 10, output: 20, cacheRead: 30, cacheWrite: 40 },
		});
	});

	it("reads a workflow agent's transcript the same way", async () => {
		const rows = await readSubagent(
			[
				subagentLine("sess-parent", {
					id: "msg_w1",
					top: { cwd: "/work/wf" },
				}),
			],
			"wf-1",
		);

		expect(rows.map((r) => [r.sessionId, r.project, r.messageId])).toEqual([
			["sess-parent", "/work/wf", "msg_w1"],
		]);
	});

	it("takes the session from the line's own sessionId over the session folder's name when they differ", async () => {
		const rows = await readSubagent([
			subagentLine("sess-from-the-line", { id: "msg_line" }),
		]);

		expect(rows.map((r) => [r.messageId, r.sessionId])).toEqual([
			["msg_line", "sess-from-the-line"],
		]);
	});

	it("falls back to the session folder's name when a sub-agent line has no usable sessionId", async () => {
		const noId = subagentLine("sess-parent", { id: "msg_none" });
		const rows = await readSubagent([
			JSON.stringify({ ...JSON.parse(noId), sessionId: undefined }),
			JSON.stringify({
				...JSON.parse(subagentLine("sess-parent", { id: "msg_empty" })),
				sessionId: "",
			}),
			JSON.stringify({
				...JSON.parse(subagentLine("sess-parent", { id: "msg_num" })),
				sessionId: 7,
			}),
		]);

		expect(rows.map((r) => [r.messageId, r.sessionId])).toEqual([
			["msg_none", "sess-parent"],
			["msg_empty", "sess-parent"],
			["msg_num", "sess-parent"],
		]);
	});

	it("reads the tools a sub-agent called by name only", async () => {
		const rows = await readSubagent([
			subagentLine("sess-parent", {
				id: "msg_t1",
				content: [
					{ type: "text", text: "SECRET MESSAGE TEXT" },
					toolUse("Bash"),
					toolUse("Read", "toolu_read"),
				],
			}),
		]);

		expect(rows).toHaveLength(1);
		expect(rows[0]?.toolsReported).toBe(true);
		expect(rows[0]?.toolCalls).toEqual(["Bash", "Read"]);
		const json = JSON.stringify(rows);
		expect(json).not.toContain("SECRET");
	});

	it("counts a sub-agent's responses as outside any skill, even when its parent session is inside one or the sub-agent calls the Skill tool itself", async () => {
		const home = await isolatedHome();
		vi.stubEnv("CLAUDE_CONFIG_DIR", home);
		await writeTranscript(home, "-proj", "sess-parent", [
			assistantLine({
				id: "msg_p1",
				content: [skillUse("review")],
				top: { sessionId: "sess-parent" },
			}),
		]);
		await writeSubagent(home, "-proj", "sess-parent", "agent-a1.jsonl", [
			subagentLine("sess-parent", {
				id: "msg_s1",
				content: [skillUse("pdf")],
			}),
			subagentLine("sess-parent", { id: "msg_s2" }),
		]);

		const rows = (
			await Promise.all(
				(await claudeSource.discover()).map((h) => claudeSource.read(h)),
			)
		).flat();

		const byId = new Map(rows.map((r) => [r.messageId, r]));
		expect(byId.get("msg_p1")?.skillInvocations).toEqual(["review"]);
		for (const id of ["msg_s1", "msg_s2"]) {
			const sub = byId.get(id);
			expect(sub?.skillsReported).toBe(true);
			expect(sub?.skill).toBeUndefined();
			expect(sub?.skillInvocations).toBeUndefined();
		}
	});
});

describe("claudeSource.read: tools", () => {
	// A read of `lines`, as [messageId, tool names the response called].
	async function toolsOf(lines: string[]) {
		const rows = await readLines(lines);
		return rows.map((row) => [row.messageId, row.toolCalls]);
	}

	it("flags every row as coming from a source that records tools, with no calls when none were made", async () => {
		const rows = await readLines([assistantLine()]);
		expect(rows[0]?.toolsReported).toBe(true);
		expect(rows[0]?.toolCalls).toBeUndefined();
	});

	it("records the name of every tool a response called, one entry per call", async () => {
		expect(
			await toolsOf([
				assistantLine({
					id: "a",
					content: [
						{ type: "text", text: "SECRET MESSAGE TEXT" },
						toolUse("Read", "toolu_1"),
						toolUse("Read", "toolu_2"),
						toolUse("Bash", "toolu_3"),
					],
				}),
				assistantLine({ id: "b" }),
			]),
		).toEqual([
			["a", ["Read", "Read", "Bash"]],
			["b", undefined],
		]);
	});

	it("gathers the calls of a response written as several lines, and counts a repeated call once", async () => {
		expect(
			await toolsOf([
				assistantLine({
					id: "a",
					content: [toolUse("Read", "toolu_1")],
					usage: { output_tokens: 5 },
				}),
				assistantLine({
					id: "a",
					content: [toolUse("Read", "toolu_1"), toolUse("Edit", "toolu_2")],
					usage: { output_tokens: 20 },
				}),
			]),
		).toEqual([["a", ["Read", "Edit"]]]);
	});

	it("counts the Skill tool as a tool, and a sub-agent's calls as its own responses'", async () => {
		expect(
			await toolsOf([
				assistantLine({ id: "a", content: [skillUse("pdf", "toolu_s")] }),
				assistantLine({
					id: "b",
					content: [toolUse("Grep", "toolu_g")],
					top: { isSidechain: true },
				}),
			]),
		).toEqual([
			["a", ["Skill"]],
			["b", ["Grep"]],
		]);
	});

	it("ignores a tool_use block with no usable name or id, and blocks that are not tool calls", async () => {
		expect(
			await toolsOf([
				assistantLine({
					id: "a",
					content: [
						toolUse(undefined, "toolu_1"),
						toolUse("", "toolu_2"),
						toolUse(7, "toolu_3"),
						toolUse("NoId", null),
						toolUse("EmptyId", ""),
						{ type: "tool_result", tool_use_id: "toolu_4", name: "NotACall" },
						"not an object",
					],
				}),
				assistantLine({ id: "b", content: "plain string content" }),
			]),
		).toEqual([
			["a", undefined],
			["b", undefined],
		]);
	});

	it("never carries what the model sent a tool, or anything but its name, into a row", async () => {
		const rows = await readLines([
			assistantLine({
				content: [
					{ type: "text", text: "SECRET MESSAGE TEXT" },
					toolUse("Bash"),
				],
			}),
		]);
		expect(rows[0]?.toolCalls).toEqual(["Bash"]);
		expect(JSON.stringify(rows)).not.toContain("SECRET");
	});
});

describe("claudeSource.read: stop reason", () => {
	// A read of `lines`, as [messageId, stop reason].
	async function stopsOf(lines: string[]) {
		const rows = await readLines(lines);
		return rows.map((row) => [row.messageId, row.stopReason]);
	}

	it("takes the reason from the line that has one: null on the first two lines of a response, tool_use on the last", async () => {
		expect(
			await stopsOf([
				assistantLine({
					id: "a",
					usage: { output_tokens: 5 },
					stopReason: null,
				}),
				assistantLine({
					id: "a",
					usage: { output_tokens: 9 },
					stopReason: null,
				}),
				assistantLine({
					id: "a",
					usage: { output_tokens: 12 },
					stopReason: "tool_use",
				}),
			]),
		).toEqual([["a", "tool_use"]]);
	});

	it("keeps the reason when the line that has it is not the line with the most output", async () => {
		expect(
			await stopsOf([
				assistantLine({
					id: "a",
					usage: { output_tokens: 50 },
					stopReason: null,
				}),
				assistantLine({
					id: "a",
					usage: { output_tokens: 5 },
					stopReason: "end_turn",
				}),
			]),
		).toEqual([["a", "end_turn"]]);
	});

	it("gives none to a response whose lines carry no reason, or a null one", async () => {
		expect(
			await stopsOf([
				assistantLine({ id: "a" }),
				assistantLine({ id: "b", stopReason: null }),
			]),
		).toEqual([
			["a", undefined],
			["b", undefined],
		]);
	});

	it.each([
		["a 200-character value", "a".repeat(200)],
		["a value with a space", "tool use"],
		["a value with an upper-case letter", "Tool_use"],
		["a value with a digit", "tool2"],
		["an empty string", ""],
		["a number", 7],
		["an object", { reason: "end_turn" }],
		["a list", ["end_turn"]],
		["true", true],
	])("drops %s", async (_name, value) => {
		const rows = await readLines([assistantLine({ stopReason: value })]);
		expect(rows).toHaveLength(1);
		expect(rows[0]?.stopReason).toBeUndefined();
	});

	it("keeps a reason of 32 characters and drops one of 33", async () => {
		const edge = `${"a".repeat(15)}_${"b".repeat(16)}`;
		expect(edge).toHaveLength(32);
		expect(
			await stopsOf([assistantLine({ id: "a", stopReason: edge })]),
		).toEqual([["a", edge]]);
		expect(
			await stopsOf([assistantLine({ id: "b", stopReason: `${edge}c` })]),
		).toEqual([["b", undefined]]);
	});

	it("ignores an unusable reason on a later line of a response that had a good one", async () => {
		expect(
			await stopsOf([
				assistantLine({ id: "a", stopReason: "max_tokens" }),
				assistantLine({ id: "a", stopReason: "Not A Word" }),
			]),
		).toEqual([["a", "max_tokens"]]);
	});

	it("takes the reason from the latest line that has a usable one", async () => {
		expect(
			await stopsOf([
				assistantLine({ id: "a", stopReason: "tool_use" }),
				assistantLine({ id: "a", stopReason: "end_turn" }),
			]),
		).toEqual([["a", "end_turn"]]);
	});

	it("reads nothing else new from the line: the row is the same with the reason added", async () => {
		const [without] = await readLines([assistantLine({ stopReason: null })]);
		const [row] = await readLines([assistantLine({ stopReason: "end_turn" })]);
		expect(row).toEqual({ ...without, stopReason: "end_turn" });
	});

	it("keeps, of two copies of a response in two transcripts, the reason of the copy de-duplication keeps", async () => {
		const home = await isolatedHome();
		vi.stubEnv("CLAUDE_CONFIG_DIR", home);
		// The copy in "resumed" has more output, so it is the one kept, and its reason comes with it.
		await writeTranscript(home, "-proj", "original", [
			assistantLine({
				id: "grew",
				usage: { output_tokens: 5 },
				stopReason: "tool_use",
			}),
		]);
		await writeTranscript(home, "-proj", "resumed", [
			assistantLine({
				id: "grew",
				usage: { output_tokens: 50 },
				stopReason: "end_turn",
			}),
		]);
		const handles = await claudeSource.discover();
		const read = await Promise.all(
			handles.map((handle) => claudeSource.read(handle)),
		);
		const kept = dedupeRows(read.flat());
		expect(read.flat()).toHaveLength(2);
		expect(kept).toHaveLength(1);
		expect(kept[0]?.tokens.output).toBe(50);
		expect(kept[0]?.stopReason).toBe("end_turn");
	});
});

describe("claudeSource.read: skills", () => {
	// A read of `lines`, as [messageId, skill the response ran inside, skills it invoked].
	async function skillsOf(lines: string[]) {
		const rows = await readLines(lines);
		return rows.map((row) => [row.messageId, row.skill, row.skillInvocations]);
	}

	it("flags every row as coming from a source that records skills, with no skill when none ran", async () => {
		const rows = await readLines([assistantLine({ id: "m1" })]);
		expect(rows[0]?.skillsReported).toBe(true);
		expect(rows[0]?.skill).toBeUndefined();
		expect(rows[0]?.skillInvocations).toBeUndefined();
	});

	it("records the invocation on the response that made it and attributes the following responses to the skill", async () => {
		const out = await skillsOf([
			userLine("please do the thing"),
			assistantLine({ id: "invoker", content: [skillUse("pdf")] }),
			userLine(TOOL_RESULT),
			assistantLine({ id: "after-1" }),
			userLine(TOOL_RESULT),
			assistantLine({ id: "after-2" }),
		]);
		expect(out).toEqual([
			// The invoking response decided to run the skill; it was not inside it.
			["invoker", undefined, ["pdf"]],
			["after-1", "pdf", undefined],
			["after-2", "pdf", undefined],
		]);
	});

	it("ends the skill at the next prompt a person types, whether it is a string or content blocks", async () => {
		const out = await skillsOf([
			assistantLine({ id: "a", content: [skillUse("one")] }),
			assistantLine({ id: "b" }),
			userLine("a new prompt"),
			assistantLine({ id: "c" }),
			assistantLine({ id: "d", content: [skillUse("two")] }),
			assistantLine({ id: "e" }),
			userLine([{ type: "text", text: "another" }]),
			assistantLine({ id: "f" }),
		]);
		expect(out).toEqual([
			["a", undefined, ["one"]],
			["b", "one", undefined],
			["c", undefined, undefined],
			["d", undefined, ["two"]],
			["e", "two", undefined],
			["f", undefined, undefined],
		]);
	});

	it("does not end the skill at the text Claude Code injects for it, a meta user line", async () => {
		const out = await skillsOf([
			assistantLine({ id: "a", content: [skillUse("pdf")] }),
			userLine(TOOL_RESULT),
			userLine([{ type: "text", text: "SKILL BODY" }], { isMeta: true }),
			assistantLine({ id: "b" }),
		]);
		expect(out).toEqual([
			["a", undefined, ["pdf"]],
			["b", "pdf", undefined],
		]);
	});

	it("does not end the skill at a user line linked to a tool call, however it is visible", async () => {
		const out = await skillsOf([
			assistantLine({ id: "a", content: [skillUse("pdf")] }),
			userLine([{ type: "text", text: "SKILL BODY" }], {
				sourceToolUseID: "toolu_pdf",
			}),
			assistantLine({ id: "b" }),
			// An empty or non-string link is no link: this is a person's prompt.
			userLine("a new prompt", { sourceToolUseID: "" }),
			assistantLine({ id: "c" }),
			assistantLine({ id: "e", content: [skillUse("xlsx")] }),
			userLine("another prompt", { sourceToolUseID: 42 }),
			assistantLine({ id: "d" }),
		]);
		expect(out).toEqual([
			["a", undefined, ["pdf"]],
			["b", "pdf", undefined],
			["c", undefined, undefined],
			["e", undefined, ["xlsx"]],
			["d", undefined, undefined],
		]);
	});

	it("ends the skill at a user line that carries typed text alongside a tool result", async () => {
		const out = await skillsOf([
			assistantLine({ id: "a", content: [skillUse("pdf")] }),
			userLine([
				{ type: "tool_result", tool_use_id: "toolu_x" },
				{ type: "text", text: "typed while the tool ran" },
			]),
			assistantLine({ id: "b" }),
		]);
		expect(out).toEqual([
			["a", undefined, ["pdf"]],
			["b", undefined, undefined],
		]);
	});

	it("ignores user lines with no usable content when deciding where a turn ends", async () => {
		const out = await skillsOf([
			assistantLine({ id: "a", content: [skillUse("pdf")] }),
			JSON.stringify({ type: "user" }),
			userLine([]),
			userLine(null),
			userLine(42),
			userLine([null, "text"]),
			assistantLine({ id: "b" }),
		]);
		expect(out).toEqual([
			["a", undefined, ["pdf"]],
			["b", "pdf", undefined],
		]);
	});

	it("hands over to a later skill, and a response inside one skill that invokes another stays in the first", async () => {
		const out = await skillsOf([
			assistantLine({ id: "a", content: [skillUse("outer")] }),
			assistantLine({ id: "b", content: [skillUse("inner")] }),
			assistantLine({ id: "c" }),
		]);
		expect(out).toEqual([
			["a", undefined, ["outer"]],
			["b", "outer", ["inner"]],
			["c", "inner", undefined],
		]);
	});

	it("takes the invocation from whichever line of a multi-line response carries it", async () => {
		const out = await skillsOf([
			assistantLine({ id: "m", content: [{ type: "text", text: "x" }] }),
			assistantLine({ id: "m", content: [skillUse("late")] }),
			assistantLine({ id: "next" }),
		]);
		expect(out).toEqual([
			["m", undefined, ["late"]],
			["next", "late", undefined],
		]);
	});

	it("keeps a response's skill and invocations when a later, fuller line of it replaces the row", async () => {
		const usage = (output: number) => ({
			input_tokens: 1,
			output_tokens: output,
		});
		const rows = await readLines([
			assistantLine({ id: "a", content: [skillUse("outer")] }),
			assistantLine({ id: "m", usage: usage(5), content: [skillUse("pdf")] }),
			assistantLine({ id: "m", usage: usage(90), content: [{ type: "text" }] }),
		]);
		const m = rows.find((row) => row.messageId === "m");
		expect(rows).toHaveLength(2);
		expect(m?.tokens.output).toBe(90);
		expect(m?.skill).toBe("outer");
		expect(m?.skillInvocations).toEqual(["pdf"]);
	});

	it("counts one tool call once, even when its line is written twice", async () => {
		const out = await skillsOf([
			assistantLine({ id: "m", content: [skillUse("pdf", "toolu_same")] }),
			assistantLine({ id: "m", content: [skillUse("pdf", "toolu_same")] }),
		]);
		expect(out).toEqual([["m", undefined, ["pdf"]]]);
	});

	it("counts two calls of the same skill as two invocations", async () => {
		const out = await skillsOf([
			assistantLine({
				id: "m",
				content: [skillUse("pdf", "toolu_1"), skillUse("pdf", "toolu_2")],
			}),
		]);
		expect(out).toEqual([["m", undefined, ["pdf", "pdf"]]]);
	});

	it("only counts the Skill tool, with a named skill", async () => {
		const out = await skillsOf([
			assistantLine({
				id: "m",
				content: [
					{ type: "tool_use", id: "t1", name: "Bash", input: { skill: "pdf" } },
					{ type: "tool_use", id: "t2", name: "Skill", input: { skill: "" } },
					{ type: "tool_use", id: "t3", name: "Skill", input: { skill: 7 } },
					{ type: "tool_use", id: "t4", name: "Skill", input: {} },
					{ type: "tool_use", id: "t5", name: "Skill" },
					{ type: "tool_use", name: "Skill", input: { skill: "no-id" } },
					{
						type: "text",
						id: "t6",
						name: "Skill",
						input: { skill: "text-block" },
					},
					null,
					"Skill",
				],
			}),
			assistantLine({ id: "next" }),
		]);
		expect(out).toEqual([
			["m", undefined, undefined],
			["next", undefined, undefined],
		]);
	});

	it("reads a response whose content is not a list as having no invocations", async () => {
		const out = await skillsOf([
			assistantLine({ id: "a", content: skillUse("pdf") }),
		]);
		expect(out).toEqual([["a", undefined, undefined]]);
	});

	it("leaves a side chain (a sub-agent's lines) out of the turn: its prompt does not end the skill and its calls are not counted, but its responses are inside it", async () => {
		const out = await skillsOf([
			assistantLine({ id: "a", content: [skillUse("pdf")] }),
			userLine("sub-agent prompt", { isSidechain: true }),
			assistantLine({
				id: "side",
				top: { isSidechain: true },
				content: [skillUse("hidden")],
			}),
			assistantLine({ id: "b" }),
		]);
		expect(out).toEqual([
			["a", undefined, ["pdf"]],
			["side", "pdf", undefined],
			["b", "pdf", undefined],
		]);
	});

	it("does not carry a skill from one transcript into another", async () => {
		const home = await isolatedHome();
		vi.stubEnv("CLAUDE_CONFIG_DIR", home);
		await writeTranscript(home, "-proj", "one", [
			assistantLine({ id: "a", content: [skillUse("pdf")] }),
		]);
		await writeTranscript(home, "-proj", "two", [assistantLine({ id: "b" })]);
		const handles = await claudeSource.discover();
		const rowsOf = async (name: string) => {
			const handle = handles.find((h) => h.path.endsWith(`${name}.jsonl`));
			if (!handle) throw new Error(`expected a handle for ${name}`);
			return claudeSource.read(handle);
		};
		expect((await rowsOf("one"))[0]?.skillInvocations).toEqual(["pdf"]);
		const two = await rowsOf("two");
		expect(two).toHaveLength(1);
		expect(two[0]?.skill).toBeUndefined();
	});

	it("never carries a prompt, skill arguments or message text into a row", async () => {
		const rows = await readLines([
			userLine("SECRET PROMPT"),
			assistantLine({ id: "a", content: [skillUse("pdf")] }),
			assistantLine({ id: "b" }),
		]);
		expect(JSON.stringify(rows)).not.toMatch(/SECRET/);
	});
});

describe("claudeSource.read: response duration", () => {
	// A response's duration is how long it took to arrive: from the user line before it (the
	// prompt, or the tool result that prompted it) to the response's own last line.
	const at = (time: string) => `2026-03-04T10:${time}Z`;
	const user = (time: string, content: unknown = "go") =>
		userLine(content, { timestamp: at(time) });
	const reply = (id: string, time: string, extra: Partial<LineOptions> = {}) =>
		assistantLine({ id, timestamp: at(time), ...extra });
	const durations = async (lines: string[]) =>
		(await readLines(lines)).map((row) => [row.messageId, row.durationMs]);

	it("is the time from the prompt to the response, in milliseconds", async () => {
		expect(
			await durations([user("00:00.000"), reply("a", "00:04.500")]),
		).toEqual([["a", 4_500]]);
	});

	it("measures a response that follows a tool result from that result, not from the prompt", async () => {
		expect(
			await durations([
				user("00:00.000"),
				reply("first", "00:03.000"),
				user("00:10.000", TOOL_RESULT),
				reply("second", "00:12.500"),
			]),
		).toEqual([
			["first", 3_000],
			["second", 2_500],
		]);
	});

	it("ends a response that was written as several lines at its last one", async () => {
		// Identical usage on both lines, so the measurement cannot come from whichever line the
		// reader happens to keep for its tokens.
		const usage = { input_tokens: 1, output_tokens: 5 };
		const rows = await readLines([
			user("00:00.000"),
			reply("a", "00:02.000", { usage }),
			reply("a", "00:04.000", { usage }),
		]);
		expect(rows).toHaveLength(1);
		expect(rows[0]?.durationMs).toBe(4_000);
	});

	it("leaves the duration off a response with nothing written before it, keeping its tokens and skills", async () => {
		const [row] = await readLines([
			reply("a", "00:04.000", { content: [skillUse("pdf")] }),
		]);
		expect(row?.messageId).toBe("a");
		expect(row).not.toHaveProperty("durationMs");
		expect(row?.tokens.output).toBe(20);
		expect(row?.skillInvocations).toEqual(["pdf"]);
	});

	it("leaves it off when the prompt or tool result before it has no usable timestamp", async () => {
		// The first prompt is timed, so a reader that kept an older prompt's time when a later
		// user line has none would measure the other two from it.
		const out = await readLines([
			user("00:00.000"),
			reply("timed", "00:02.000"),
			userLine("go", { timestamp: undefined }),
			reply("missing", "00:04.000"),
			userLine("go", { timestamp: "yesterday-ish" }),
			reply("garbled", "00:08.000"),
		]);
		expect(out.map((row) => [row.messageId, row.durationMs])).toEqual([
			["timed", 2_000],
			["missing", undefined],
			["garbled", undefined],
		]);
		expect(out[1]).not.toHaveProperty("durationMs");
		expect(out[2]).not.toHaveProperty("durationMs");
	});

	it("starts a response at the user line before its first line, not one written while it streamed", async () => {
		expect(
			await durations([
				user("00:00.000"),
				reply("a", "00:02.000"),
				user("00:03.000", TOOL_RESULT),
				reply("a", "00:05.000"),
			]),
		).toEqual([["a", 5_000]]);
	});

	it("leaves it off when the response is not later than the prompt: zero is not a measurement", async () => {
		const out = await readLines([
			user("00:05.000"),
			reply("same", "00:05.000"),
			user("00:09.000"),
			reply("earlier", "00:08.000"),
		]);
		expect(out.map((row) => row.messageId)).toEqual(["same", "earlier"]);
		for (const row of out) expect(row).not.toHaveProperty("durationMs");
	});

	// Lines of the other types (system, progress, queue-operation, file-history-snapshot, ...)
	// are bookkeeping: they are not a prompt, whether or not they carry a timestamp.
	const bookkeeping = (type: string, time?: string) =>
		JSON.stringify({ type, ...(time ? { timestamp: at(time) } : {}) });

	it("is not dropped by a bookkeeping line with no timestamp written between the prompt and the response", async () => {
		expect(
			await durations([
				user("00:00.000"),
				bookkeeping("file-history-snapshot"),
				bookkeeping("queue-operation"),
				reply("a", "00:04.000"),
			]),
		).toEqual([["a", 4_000]]);
	});

	it("is not shortened by a timestamped system or progress line written while the response was generated", async () => {
		expect(
			await durations([
				user("00:00.000"),
				bookkeeping("system", "00:01.000"),
				bookkeeping("progress", "00:03.000"),
				reply("a", "00:04.000"),
			]),
		).toEqual([["a", 4_000]]);
	});
});

describe("claudeSource.read: provider rules for cloud model ids", () => {
	const M = 1_000_000;

	// Reads one transcript and prices it against the LiteLLM fixture, the real source -> price path.
	async function pricedFor(model: string) {
		const rows = await readLines([
			assistantLine({
				model,
				usage: { input_tokens: M, output_tokens: 0 },
			}),
		]);
		return price(rows, {
			cacheDir: await newCacheDir(),
			fetch: fakeFetch(LITELLM_FIXTURE),
			warn: () => {},
		});
	}

	it("prices a Bedrock inference-profile id at the Bedrock rate, not as unpriced", async () => {
		const [row] = await pricedFor(
			"us.anthropic.claude-sonnet-4-5-20250929-v1:0",
		);

		expect(row).toMatchObject({
			provider: "amazon-bedrock",
			unpriced: false,
		});
		// The us. key lists $3.30 per M input tokens; the bare Anthropic id would not match it.
		expect(row?.notionalCost).toBeCloseTo(3.3, 9);
	});

	it("prices an un-prefixed Bedrock model id", async () => {
		const [row] = await pricedFor("anthropic.claude-sonnet-4-5-20250929-v1:0");

		expect(row).toMatchObject({ provider: "amazon-bedrock", unpriced: false });
		expect(row?.notionalCost).toBeCloseTo(3, 9);
	});

	it("prices a Vertex AI id (model@date) under the Vertex Anthropic rule", async () => {
		const [row] = await pricedFor("claude-sonnet-4-5@20250929");

		expect(row).toMatchObject({
			provider: "google-vertex-anthropic",
			unpriced: false,
		});
		expect(row?.notionalCost).toBeCloseTo(3, 9);
	});

	it("keeps a plain Anthropic API id on the Anthropic rule", async () => {
		const [row] = await pricedFor("claude-sonnet-4-5");

		expect(row).toMatchObject({ provider: "anthropic", unpriced: false });
		expect(row?.notionalCost).toBeCloseTo(3, 9);
	});

	it("leaves an unknown Bedrock-shaped id unpriced, with its tokens kept", async () => {
		const [row] = await pricedFor("us.anthropic.claude-sonnet-9-99-v1:0");

		expect(row).toMatchObject({
			provider: "amazon-bedrock",
			unpriced: true,
			notionalCost: 0,
		});
		expect(row?.tokens.input).toBe(M);
	});
});

describe("claudeSource through runCli: one response in two transcripts", () => {
	const FILES = new Map<string, StaticFile>([
		[
			"/index.html",
			{ contentType: "text/html; charset=utf-8", body: Buffer.from("<html>") },
		],
	]);

	// Drives the real discover/read of the Claude source through runCli, with the rest faked.
	async function runOver(config: string) {
		vi.stubEnv("CLAUDE_CONFIG_DIR", config);
		const combined = combineSources([claudeSource]);
		let scanned = 0;
		let data = "";
		const deps: CliDeps = {
			nodeVersion: "99.0.0",
			readPackageJson: async () => "{}",
			loadAssets: async () => FILES,
			discover: combined.discover,
			read: combined.read,
			stat: async (handle) => {
				const { size, mtimeMs } = await stat(handle.path);
				return { size, mtimeMs };
			},
			now: () => new Date(),
			price: async (rows) => {
				scanned = rows.length;
				return rows.map((row) => ({
					...row,
					notionalCost: 1,
					unpriced: false,
					rateCard: {
						provider: row.provider,
						model: row.model,
						rates: null,
						tableKey: null,
						listPrice: false,
						overridden: false,
					},
				}));
			},
			priceAgain: async () => [],
			serve: async (site) => {
				data = site.data("30d", null);
				return {
					url: "http://127.0.0.1:1/",
					port: 1,
					close: async () => {},
					closed: new Promise(() => {}),
				};
			},
			openBrowser: async () => {},
			stdout: () => {},
			stderr: () => {},
		};
		const code = await runCli(["--no-open"], deps);
		return { code, scanned, data };
	}

	it("counts a response once when a resumed session copied it into a second transcript", async () => {
		const home = await isolatedHome();
		const today = new Date().toISOString();
		await writeTranscript(home, "-proj", "original", [
			assistantLine({ id: "msg_a", timestamp: today }),
			assistantLine({ id: "msg_b", timestamp: today }),
			assistantLine({ id: "msg_c", timestamp: today }),
		]);
		await writeTranscript(home, "-proj", "resumed", [
			assistantLine({ id: "msg_b", timestamp: today }),
			assistantLine({ id: "msg_c", timestamp: today }),
			assistantLine({ id: "msg_d", timestamp: today }),
		]);

		const { code, scanned, data } = await runOver(home);

		expect(code).toBe(EXIT_OK);
		expect(scanned).toBe(4);
		const days = (JSON.parse(data) as { days: { responses: number }[] }).days;
		expect(days.reduce((n, day) => n + day.responses, 0)).toBe(4);
	});

	it("counts a session's sub-agent responses with the session's: two in the parent plus three in a sub-agent file are five rows and their summed tokens", async () => {
		const home = await isolatedHome();
		vi.stubEnv("CLAUDE_CONFIG_DIR", home);
		const today = new Date().toISOString();
		const usage = (n: number) => ({ input_tokens: n, output_tokens: n * 2 });
		await writeTranscript(home, "-proj", "sess-p", [
			assistantLine({
				id: "msg_p1",
				timestamp: today,
				usage: usage(1),
				top: { sessionId: "sess-p" },
			}),
			assistantLine({
				id: "msg_p2",
				timestamp: today,
				usage: usage(2),
				top: { sessionId: "sess-p" },
			}),
		]);
		await writeSubagent(home, "-proj", "sess-p", "agent-a1.jsonl", [
			subagentLine("sess-p", {
				id: "msg_s1",
				timestamp: today,
				usage: usage(4),
			}),
			subagentLine("sess-p", {
				id: "msg_s2",
				timestamp: today,
				usage: usage(8),
			}),
			subagentLine("sess-p", {
				id: "msg_s3",
				timestamp: today,
				usage: usage(16),
			}),
		]);

		const { code, scanned, data } = await runOver(home);

		expect(code).toBe(EXIT_OK);
		expect(scanned).toBe(5);
		const sessions = (
			JSON.parse(data) as {
				sessions: { sessionId: string; responses: number; tokens: number }[];
			}
		).sessions;
		expect(sessions).toHaveLength(1);
		expect(sessions[0]).toMatchObject({
			sessionId: "sess-p",
			responses: 5,
			tokens: 31 + 62,
		});
	});

	it("counts a response once when it is inline in the parent transcript as a sidechain line and again in a sub-agent file", async () => {
		const home = await isolatedHome();
		const today = new Date().toISOString();
		await writeTranscript(home, "-proj", "sess-p", [
			assistantLine({ id: "msg_p1", timestamp: today }),
			subagentLine("sess-p", { id: "msg_both", timestamp: today }),
		]);
		await writeSubagent(home, "-proj", "sess-p", "agent-a1.jsonl", [
			subagentLine("sess-p", { id: "msg_both", timestamp: today }),
			subagentLine("sess-p", { id: "msg_only", timestamp: today }),
		]);

		const { code, scanned, data } = await runOver(home);

		expect(code).toBe(EXIT_OK);
		expect(scanned).toBe(3);
		const days = (JSON.parse(data) as { days: { responses: number }[] }).days;
		expect(days.reduce((n, day) => n + day.responses, 0)).toBe(3);
	});

	it("keeps the copy that has a duration when a response is copied with and without one", async () => {
		const home = await isolatedHome();
		const now = Date.now();
		const reply = (id: string) =>
			assistantLine({ id, timestamp: new Date(now).toISOString() });
		const prompt = userLine("go", {
			timestamp: new Date(now - 3_000).toISOString(),
		});
		// Each response is copied once with a prompt before it (so it has a duration) and once
		// without. Each transcript is first for one of the two responses, whichever order the
		// directory is read in.
		await writeTranscript(home, "-proj", "first", [
			reply("msg_x"),
			prompt,
			reply("msg_y"),
		]);
		await writeTranscript(home, "-proj", "second", [
			reply("msg_y"),
			prompt,
			reply("msg_x"),
		]);

		const { data } = await runOver(home);

		const { latency } = JSON.parse(data);
		expect(latency.sources).toEqual([
			{ source: "claude", responses: 2, timed: 2 },
		]);
		expect(
			latency.byModel.map((m: { responses: number }) => m.responses),
		).toEqual([2]);
	});

	it("serves each skill's invocations, responses and cost, counting a copied response once", async () => {
		const home = await isolatedHome();
		const today = new Date().toISOString();
		const lines = [
			userLine("go"),
			assistantLine({
				id: "msg_a",
				timestamp: today,
				content: [skillUse("pdf")],
			}),
			assistantLine({ id: "msg_b", timestamp: today }),
			assistantLine({ id: "msg_c", timestamp: today }),
		];
		await writeTranscript(home, "-proj", "original", lines);
		await writeTranscript(home, "-proj", "resumed", [
			...lines,
			userLine("again"),
			assistantLine({ id: "msg_d", timestamp: today }),
		]);

		const { data } = await runOver(home);

		// Four responses at a notional $1 each; two of them ran inside the one invocation.
		expect(JSON.parse(data).skills).toEqual({
			reportingResponses: 4,
			bySkill: [
				{ skill: "pdf", invocations: 1, responses: 2, notionalCost: 2 },
			],
		});
	});
	it("serves the share of responses that called a tool and each tool's calls, never what was sent to it", async () => {
		const home = await isolatedHome();
		const today = new Date().toISOString();
		const lines = [
			userLine("go"),
			assistantLine({
				id: "msg_a",
				timestamp: today,
				content: [toolUse("Read", "toolu_1"), toolUse("Read", "toolu_2")],
			}),
			assistantLine({ id: "msg_b", timestamp: today }),
		];
		await writeTranscript(home, "-proj", "original", lines);
		await writeTranscript(home, "-proj", "resumed", [
			...lines,
			userLine("again"),
			assistantLine({
				id: "msg_c",
				timestamp: today,
				content: [toolUse("Bash", "toolu_3")],
			}),
		]);

		const { data } = await runOver(home);

		expect(JSON.parse(data).efficiency).toMatchObject({
			responses: 3,
			toolReportingResponses: 3,
			toolUsingResponses: 2,
			toolCalls: [
				{ tool: "Read", calls: 2 },
				{ tool: "Bash", calls: 1 },
			],
		});
		expect(data).not.toContain("SECRET");
	});
});
