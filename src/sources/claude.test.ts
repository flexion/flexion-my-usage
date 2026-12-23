import { mkdir, readdir, writeFile } from "node:fs/promises";
import { homedir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { afterEach, describe, expect, it, vi } from "vitest";
import { makeFixtureDir } from "../__tests__/test-fixture-root.js";
import {
	claudeSource,
	discoverTranscripts,
	type ListDirectory,
} from "./claude.js";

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
}

function assistantLine(options: LineOptions = {}): string {
	return JSON.stringify({
		type: "assistant",
		sessionId: "ignored-in-favor-of-the-file-name",
		timestamp: options.timestamp ?? "2026-03-04T05:06:07.000Z",
		message: {
			id: options.id ?? "msg_1",
			type: "message",
			role: "assistant",
			model: options.model ?? "claude-opus-4-5-20251101",
			content: [{ type: "text", text: "SECRET MESSAGE TEXT" }],
			usage: options.usage ?? {
				input_tokens: 10,
				output_tokens: 20,
				cache_read_input_tokens: 30,
				cache_creation_input_tokens: 40,
			},
		},
	});
}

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

	it("finds every projects/*/*.jsonl and nothing else", async () => {
		const home = await isolatedHome();
		vi.stubEnv("CLAUDE_CONFIG_DIR", home);
		const a = await writeTranscript(home, "-proj-a", "one", []);
		const b = await writeTranscript(home, "-proj-a", "two", []);
		const c = await writeTranscript(home, "-proj-b", "three", []);
		// Decoys: wrong extension, a loose file in projects/, a deeper file (subagent
		// transcripts live below a session directory), and a directory named like a transcript.
		await writeFile(join(home, "projects", "-proj-a", "notes.txt"), "");
		await writeFile(join(home, "projects", "loose.jsonl"), "");
		await mkdir(join(home, "projects", "-proj-a", "one", "subagents"), {
			recursive: true,
		});
		await writeFile(
			join(home, "projects", "-proj-a", "one", "subagents", "agent.jsonl"),
			"",
		);
		await mkdir(join(home, "projects", "-proj-b", "dir.jsonl"));

		const handles = await claudeSource.discover();

		expect(handles.map((h) => h.path).sort()).toEqual([a, b, c].sort());
		expect(handles.every((h) => h.source === claudeSource.name)).toBe(true);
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
