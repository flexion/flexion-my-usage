import { mkdir, readdir, stat, symlink, writeFile } from "node:fs/promises";
import { homedir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { zstdCompressSync } from "node:zlib";
import { afterEach, describe, expect, it, vi } from "vitest";
import { makeFixtureDir } from "../__tests__/test-fixture-root.js";
import { aggregateSessions } from "../aggregate.js";
import { type CliDeps, EXIT_OK, runCli } from "../cli.js";
import {
	fakeFetch,
	LITELLM_FIXTURE,
	useTempCacheDirs,
} from "../pricing.fixtures.js";
import { price } from "../pricing.js";
import type { StaticFile } from "../server.js";
import type { ListDirectory } from "./claude.js";
import { codexSource, discoverRollouts } from "./codex.js";
import { combineSources } from "./combine.js";
import { dedupeRows } from "./dedupe.js";

// Fixtures are small synthetic rollouts written into a throwaway directory, in the shape Codex CLI
// 0.175.0 (openai/codex tag rust-v0.175.0) wrote when run against a loopback stub provider. The
// tests point CODEX_HOME / HOME at that directory, so nothing here ever reads the real ~/.codex.
// No real or generated session file is committed.
//
// Line shape (one JSON object per line): { timestamp, ordinal, type, payload }.
//   session_meta        payload { id, session_id, cwd, cli_version, model_provider, history_mode, ... }
//   turn_context        payload { turn_id, model, ... }
//   response_item       payload { type: "message", role, content: [{ text }] }  (text: never read)
//   token_usage_record  payload { thread_id, turn_id, session_id, response_id, model,
//                                 usage, turn_token_usage, thread_token_usage }
//                       `usage` is this one response's; the other two are running totals.
//   event_msg           payload { type: "token_count", info: { total_token_usage, last_token_usage } }
//                       `last_token_usage` is the latest response's, `total_token_usage` the running
//                       total. Every response writes a token_usage_record then a token_count; rollouts
//                       from older versions hold only the token_count.
// A usage object is { input_tokens (includes cached and cache-write), cached_input_tokens,
// cache_write_input_tokens, output_tokens (includes reasoning), reasoning_output_tokens, total_tokens }.

const fixtureDir = makeFixtureDir(
	fileURLToPath(
		new URL("../../node_modules/.cache/my-usage-tests/codex/", import.meta.url),
	),
);

const newCacheDir = useTempCacheDirs();

afterEach(() => {
	vi.unstubAllEnvs();
});

async function isolatedHome(): Promise<string> {
	const home = await fixtureDir();
	// Every home lookup points at the sandbox, and an ambient CODEX_HOME on the developer's or
	// CI's machine must not leak in.
	vi.stubEnv("HOME", home);
	vi.stubEnv("USERPROFILE", home);
	vi.stubEnv("CODEX_HOME", undefined);
	return home;
}

interface Usage {
	input_tokens?: unknown;
	cached_input_tokens?: unknown;
	cache_write_input_tokens?: unknown;
	output_tokens?: unknown;
	reasoning_output_tokens?: unknown;
	total_tokens?: unknown;
}

const TS = "2026-03-04T05:06:07.000Z";
const THREAD = "019f0000-aaaa-7000-8000-000000000001";

function usage(overrides: Usage = {}): Usage {
	return {
		input_tokens: 1000,
		cached_input_tokens: 400,
		cache_write_input_tokens: 0,
		output_tokens: 50,
		reasoning_output_tokens: 7,
		total_tokens: 1050,
		...overrides,
	};
}

function line(
	type: string,
	payload: unknown,
	timestamp = TS,
	ordinal = 0,
): string {
	return JSON.stringify({ timestamp, ordinal, type, payload });
}

function sessionMeta(
	overrides: Record<string, unknown> = {},
	timestamp = TS,
): string {
	return line(
		"session_meta",
		{
			account_scoped: true,
			session_id: THREAD,
			id: THREAD,
			timestamp,
			cwd: "/work",
			originator: "codex_exec",
			cli_version: "0.175.0",
			source: "exec",
			model_provider: "openai",
			base_instructions: { text: "SECRET BASE INSTRUCTIONS" },
			history_mode: "paginated",
			...overrides,
		},
		timestamp,
	);
}

function turnContext(model: unknown = "gpt-5", timestamp = TS): string {
	return line(
		"turn_context",
		{ turn_id: "turn-1", cwd: "/work", approval_policy: "never", model },
		timestamp,
	);
}

interface RecordOptions {
	id?: unknown;
	model?: unknown;
	timestamp?: string;
	usage?: Usage;
	thread?: Usage;
}

function record(options: RecordOptions = {}): string {
	const each = options.usage ?? usage();
	return line(
		"token_usage_record",
		{
			thread_id: THREAD,
			turn_id: "turn-1",
			session_id: THREAD,
			root_turn_id: "turn-1",
			response_id: options.id ?? "resp_1",
			...("model" in options ? { model: options.model } : { model: "gpt-5" }),
			usage: each,
			turn_token_usage: options.thread ?? each,
			thread_token_usage: options.thread ?? each,
		},
		options.timestamp ?? TS,
	);
}

function tokenCount(last: Usage, total: Usage = last, timestamp = TS): string {
	return line(
		"event_msg",
		{
			type: "token_count",
			info: {
				total_token_usage: total,
				last_token_usage: last,
				model_context_window: 258400,
			},
			rate_limits: { limit_id: "codex" },
		},
		timestamp,
	);
}

function messageLine(): string {
	return line("response_item", {
		type: "message",
		id: "msg_1",
		role: "assistant",
		content: [{ type: "output_text", text: "SECRET MESSAGE TEXT" }],
	});
}

// A tool call as a rollout records it between the model starting a response and its usage record.
// `arguments` and `input` are what the model sent the tool: never read.
function toolCall(type: string, fields: Record<string, unknown> = {}): string {
	return line("response_item", {
		type,
		call_id: "call_1",
		arguments: '{"command":["SECRET ARGUMENTS"]}',
		input: "SECRET INPUT",
		action: { command: ["SECRET ACTION"] },
		...fields,
	});
}

async function writeRollout(
	codexHome: string,
	name: string,
	lines: string[],
	day = "2026/03/04",
): Promise<string> {
	const dir = join(codexHome, "sessions", day);
	await mkdir(dir, { recursive: true });
	const path = join(dir, `rollout-2026-03-04T05-06-07-${name}.jsonl`);
	await writeFile(path, `${lines.join("\n")}\n`);
	return path;
}

// Reads one rollout made of `lines` through the public discover() -> read() path.
async function readLines(lines: string[], name = THREAD) {
	const home = await isolatedHome();
	vi.stubEnv("CODEX_HOME", home);
	await writeRollout(home, name, lines);
	const handles = await codexSource.discover();
	const [handle] = handles;
	if (!handle) throw new Error("expected one handle");
	return codexSource.read(handle);
}

// An archived rollout: Codex moves a session's rollout, under the same name, into the flat
// <codex home>/archived_sessions folder.
async function writeArchived(
	codexHome: string,
	name: string,
	lines: string[],
	compressed = false,
): Promise<string> {
	const dir = join(codexHome, "archived_sessions");
	await mkdir(dir, { recursive: true });
	const base = `rollout-2026-03-04T05-06-07-${name}.jsonl`;
	const path = join(dir, compressed ? `${base}.zst` : base);
	const body = Buffer.from(`${lines.join("\n")}\n`);
	await writeFile(path, compressed ? zstdCompressSync(body) : body);
	return path;
}

// Every row of every handle discover() returns, read in discovery order.
async function readEverything() {
	const handles = await codexSource.discover();
	return (await Promise.all(handles.map((h) => codexSource.read(h)))).flat();
}

describe("codexSource.discover", () => {
	it("returns no handles when the Codex home has no sessions", async () => {
		const home = await isolatedHome();
		vi.stubEnv("CODEX_HOME", join(home, "absent"));

		expect(await codexSource.discover()).toEqual([]);
	});

	it("finds every rollout under sessions/YYYY/MM/DD and nothing else", async () => {
		const home = await isolatedHome();
		vi.stubEnv("CODEX_HOME", home);
		const a = await writeRollout(home, "a", [], "2026/03/04");
		const b = await writeRollout(home, "b", [], "2026/03/04");
		const c = await writeRollout(home, "c", [], "2026/01/31");
		// Decoys: wrong extension, wrong name, a directory named like a rollout, and a rollout
		// outside sessions/.
		await writeFile(
			join(home, "sessions", "2026", "03", "04", "notes.txt"),
			"",
		);
		await writeFile(join(home, "sessions", "2026", "03", "04", "x.jsonl"), "");
		await mkdir(join(home, "sessions", "2026", "03", "rollout-dir.jsonl"));
		await writeFile(join(home, "rollout-2026-outside.jsonl"), "");
		// A name that only starts or ends like a rollout.
		const day = join(home, "sessions", "2026", "03", "04");
		await writeFile(
			join(day, `rollout-2026-03-04T05-06-07-${THREAD}.jsonl.bak`),
			"",
		);
		await writeFile(
			join(day, `rollout-2026-03-04T05-06-07-${THREAD}.jsonl.zst.tmp`),
			"",
		);
		await writeFile(
			join(day, `rollout-2026-03-04T05-06-07-${THREAD}.json`),
			"",
		);

		const handles = await codexSource.discover();

		expect(handles.map((h) => h.path).sort()).toEqual([a, b, c].sort());
		expect(handles.every((h) => h.source === codexSource.name)).toBe(true);
	});

	it.skipIf(process.platform === "win32")(
		"does not follow a symlink, to a rollout or to a directory",
		async () => {
			const home = await isolatedHome();
			vi.stubEnv("CODEX_HOME", home);
			const real = await writeRollout(home, "real", [], "2026/03/04");
			const day = join(home, "sessions", "2026", "03", "04");
			await symlink(real, join(day, "rollout-2026-03-04T05-06-07-link.jsonl"));
			await symlink(
				join(home, "sessions", "2026", "03"),
				join(home, "sessions", "2026", "loop"),
			);

			const handles = await codexSource.discover();

			expect(handles).toEqual([{ source: "codex", path: real }]);
		},
	);

	it("finds a compressed rollout, rollout-*.jsonl.zst", async () => {
		const home = await isolatedHome();
		vi.stubEnv("CODEX_HOME", home);
		const dir = join(home, "sessions", "2026", "03", "04");
		await mkdir(dir, { recursive: true });
		const path = join(dir, `rollout-2026-03-04T05-06-07-${THREAD}.jsonl.zst`);
		await writeFile(path, zstdCompressSync(Buffer.from("")));
		await writeFile(join(dir, `rollout-2026-03-04T05-06-07-${THREAD}.zst`), "");

		expect(await codexSource.discover()).toEqual([{ source: "codex", path }]);
	});

	it("falls back to ~/.codex when CODEX_HOME is unset", async () => {
		const home = await isolatedHome();
		const path = await writeRollout(join(home, ".codex"), "s", []);

		expect(homedir()).toBe(home);
		expect(await codexSource.discover()).toEqual([{ source: "codex", path }]);
	});

	it("treats an empty CODEX_HOME as unset", async () => {
		const home = await isolatedHome();
		const path = await writeRollout(join(home, ".codex"), "s", []);
		vi.stubEnv("CODEX_HOME", "");

		expect(await codexSource.discover()).toEqual([{ source: "codex", path }]);
	});

	it("uses CODEX_HOME instead of ~/.codex when set", async () => {
		const home = await isolatedHome();
		await writeRollout(join(home, ".codex"), "from-home", []);
		const custom = join(home, "custom-codex");
		const path = await writeRollout(custom, "from-custom", []);
		vi.stubEnv("CODEX_HOME", custom);

		expect(await codexSource.discover()).toEqual([{ source: "codex", path }]);
	});
});

describe("codexSource.discover: archived_sessions", () => {
	it("finds a rollout under sessions/ and one directly under archived_sessions/, plain and compressed", async () => {
		const home = await isolatedHome();
		vi.stubEnv("CODEX_HOME", home);
		const live = await writeRollout(home, "live", [], "2026/12/01");
		const plain = await writeArchived(home, "plain", []);
		const zst = await writeArchived(home, "zst", [], true);

		const handles = await codexSource.discover();

		expect(handles.map((h) => h.path).sort()).toEqual(
			[live, plain, zst].sort(),
		);
		expect(handles.every((h) => h.source === codexSource.name)).toBe(true);
	});

	it("finds nothing else in archived_sessions", async () => {
		const home = await isolatedHome();
		vi.stubEnv("CODEX_HOME", home);
		const archived = join(home, "archived_sessions");
		const kept = await writeArchived(home, "kept", []);
		await writeFile(join(archived, "notes.txt"), "");
		await writeFile(join(archived, "x.jsonl"), "");
		await writeFile(join(archived, `rollout-2026-${THREAD}.jsonl.bak`), "");
		await writeFile(join(archived, `rollout-2026-${THREAD}.zst`), "");
		await mkdir(join(archived, "rollout-dir.jsonl"));

		expect(await codexSource.discover()).toEqual([
			{ source: "codex", path: kept },
		]);
	});

	it("is silent about a missing archived_sessions folder, the normal case", async () => {
		const home = await isolatedHome();
		vi.stubEnv("CODEX_HOME", home);
		const live = await writeRollout(home, "live", [], "2026/12/01");

		expect(await codexSource.discover()).toEqual([
			{ source: "codex", path: live },
		]);
	});

	it("finds archived rollouts when there is no sessions folder", async () => {
		const home = await isolatedHome();
		vi.stubEnv("CODEX_HOME", home);
		const archived = await writeArchived(home, "only", []);

		expect(await codexSource.discover()).toEqual([
			{ source: "codex", path: archived },
		]);
	});

	it("reads the archived folder of the same Codex home as sessions/ (~/.codex by default)", async () => {
		const home = await isolatedHome();
		const archived = await writeArchived(join(home, ".codex"), "d", []);

		expect(await codexSource.discover()).toEqual([
			{ source: "codex", path: archived },
		]);
	});

	it("counts the responses of a sessions rollout and an archived one together", async () => {
		const home = await isolatedHome();
		vi.stubEnv("CODEX_HOME", home);
		await writeRollout(
			home,
			"live",
			[
				sessionMeta({ id: "live" }),
				record({ id: "resp_live", usage: usage({ output_tokens: 10 }) }),
			],
			"2026/12/01",
		);
		await writeArchived(home, "old", [
			sessionMeta({ id: "old" }),
			record({ id: "resp_old1", usage: usage({ output_tokens: 20 }) }),
			record({ id: "resp_old2", usage: usage({ output_tokens: 30 }) }),
		]);

		const rows = await readEverything();

		expect(rows.map((row) => row.messageId).sort()).toEqual([
			"resp_live",
			"resp_old1",
			"resp_old2",
		]);
		expect(
			rows.reduce((n, row) => n + row.tokens.output + row.tokens.reasoning, 0),
		).toBe(60);
	});

	it("reads a compressed archived rollout like any other", async () => {
		const home = await isolatedHome();
		vi.stubEnv("CODEX_HOME", home);
		await writeArchived(
			home,
			"old",
			[
				sessionMeta({ id: "old", session_id: "old" }),
				record({ id: "resp_z" }),
			],
			true,
		);

		const rows = await readEverything();

		expect(rows.map((row) => row.messageId)).toEqual(["resp_z"]);
		expect(rows[0]?.sessionId).toBe("old");
	});

	it("counts each response once when a rollout is in both folders", async () => {
		const home = await isolatedHome();
		vi.stubEnv("CODEX_HOME", home);
		const lines = [
			sessionMeta({ id: "both" }),
			record({ id: "resp_1" }),
			record({ id: "resp_2" }),
		];
		await writeRollout(home, "both", lines, "2026/12/01");
		await writeArchived(home, "both", lines);

		const handles = await codexSource.discover();
		const everything = await readEverything();
		const rows = dedupeRows(everything);

		// Both copies are read, so the single copy below is dedupe's doing, not a folder skipped.
		expect(handles).toHaveLength(2);
		expect(everything.map((row) => row.messageId).sort()).toEqual([
			"resp_1",
			"resp_1",
			"resp_2",
			"resp_2",
		]);
		expect(rows.map((row) => row.messageId).sort()).toEqual([
			"resp_1",
			"resp_2",
		]);
	});

	it("counts each response of an older rollout (token_count only) once when it is in both folders", async () => {
		const home = await isolatedHome();
		vi.stubEnv("CODEX_HOME", home);
		const lines = [
			sessionMeta({ id: "both" }),
			turnContext(),
			tokenCount(usage()),
		];
		await writeRollout(home, "both", lines, "2026/12/01");
		await writeArchived(home, "both", lines, true);

		const everything = await readEverything();
		const rows = dedupeRows(everything);

		// Both copies are read, so the single row below is dedupe's doing, not a folder skipped.
		expect(everything).toHaveLength(2);
		expect(rows).toHaveLength(1);
	});
});

describe("discoverRollouts", () => {
	const failing =
		(code: string, bad: string) =>
		(path: string): ReturnType<ListDirectory> => {
			if (path.endsWith(bad)) {
				return Promise.reject(Object.assign(new Error(code), { code }));
			}
			return readdir(path, { withFileTypes: true });
		};

	it("keeps the other days' rollouts when one directory cannot be listed", async () => {
		const home = await isolatedHome();
		const a = await writeRollout(home, "a", [], "2026/03/03");
		await writeRollout(home, "lost", [], "2026/03/04");
		const c = await writeRollout(home, "c", [], "2026/03/05");

		const handles = await discoverRollouts(
			join(home, "sessions"),
			failing("EACCES", join("03", "04")),
		);

		expect(handles.map((h) => h.path).sort()).toEqual([a, c].sort());
	});

	it("still surfaces an unexpected error from one directory", async () => {
		const home = await isolatedHome();
		await writeRollout(home, "lost", [], "2026/03/04");

		await expect(
			discoverRollouts(
				join(home, "sessions"),
				failing("EIO", join("03", "04")),
			),
		).rejects.toThrow(/EIO/);
	});
});

describe("codexSource.read", () => {
	it("normalizes one response from a token_usage_record", async () => {
		const rows = await readLines([sessionMeta(), turnContext(), record()]);

		expect(rows).toEqual([
			{
				source: "codex",
				provider: "openai",
				model: "gpt-5",
				timestamp: new Date(TS),
				sessionId: THREAD,
				messageId: "resp_1",
				// The rollout's working directory.
				project: "/work",
				// Rollouts record the tool calls each response made.
				toolsReported: true,
				// input_tokens includes the cached tokens; output_tokens includes the reasoning ones.
				tokens: {
					input: 600,
					output: 43,
					reasoning: 7,
					cacheRead: 400,
					cacheWrite: 0,
				},
			},
		]);
	});

	it("never carries message text, instructions or any path but the cwd into a row", async () => {
		const rows = await readLines([
			sessionMeta({
				git: {
					repository_url: "/SENTINEL-REPO",
					branch: "SENTINEL-BRANCH",
				},
				writable_roots: ["/SENTINEL-META-ROOT"],
			}),
			// Before any turn_context, so the session_meta's own fields are what a row reads.
			record({ id: "resp_0" }),
			messageLine(),
			line("turn_context", {
				turn_id: "turn-1",
				cwd: "/work",
				approval_policy: "never",
				model: "gpt-5",
				sandbox_policy: {
					type: "workspace-write",
					writable_roots: ["/SENTINEL-ROOT"],
				},
			}),
			record(),
		]);

		const text = JSON.stringify(rows);
		expect(text).not.toContain("SECRET");
		expect(text).not.toContain("SENTINEL");
		// The working directory is the one path a row keeps.
		expect(rows.map((row) => row.project)).toEqual(["/work", "/work"]);
	});

	describe("project", () => {
		const context = (cwd: unknown, timestamp = TS) =>
			line("turn_context", { turn_id: "t", cwd, model: "gpt-5" }, timestamp);
		const projectsOf = async (lines: string[]) =>
			(await readLines(lines)).map((row) => [row.messageId, row.project]);

		it("is the cwd of the session_meta, when no turn names another", async () => {
			expect(
				await projectsOf([
					sessionMeta({ cwd: "/work/app" }),
					line("turn_context", { model: "gpt-5" }),
					record(),
				]),
			).toEqual([["resp_1", "/work/app"]]);
		});

		it("follows the cwd of the latest turn_context, so a move between turns is seen", async () => {
			expect(
				await projectsOf([
					sessionMeta({ cwd: "/work/app" }),
					context("/work/first"),
					record({ id: "resp_1" }),
					context("/work/second"),
					record({ id: "resp_2", thread: usage({ input_tokens: 5000 }) }),
					// A turn that names no cwd stays where the last one was.
					line("turn_context", { model: "gpt-5" }),
					record({ id: "resp_3", thread: usage({ input_tokens: 6000 }) }),
				]),
			).toEqual([
				["resp_1", "/work/first"],
				["resp_2", "/work/second"],
				["resp_3", "/work/second"],
			]);
		});

		it("is also on a response read from a token_count alone", async () => {
			const rows = await readLines([
				sessionMeta({ cwd: "/work/legacy" }),
				line("turn_context", { model: "gpt-5" }),
				tokenCount(usage()),
			]);
			expect(rows.map((row) => row.project)).toEqual(["/work/legacy"]);
		});

		it.each([
			["is missing", undefined],
			["is empty", ""],
			["is not text", 7],
		])(
			"is absent when no cwd is given and the session_meta's %s",
			async (_name, cwd) => {
				const [row] = await readLines([
					sessionMeta({ cwd }),
					line("turn_context", { model: "gpt-5" }),
					record(),
				]);
				expect(row).not.toHaveProperty("project");
			},
		);
	});

	it("takes the response's own usage, not the running totals", async () => {
		const first = usage();
		const second = usage({
			input_tokens: 2000,
			cached_input_tokens: 800,
			output_tokens: 100,
			reasoning_output_tokens: 14,
			total_tokens: 2100,
		});
		const total = usage({
			input_tokens: 3000,
			cached_input_tokens: 1200,
			output_tokens: 150,
			reasoning_output_tokens: 21,
			total_tokens: 3150,
		});

		const rows = await readLines([
			sessionMeta(),
			record({ id: "resp_1", usage: first }),
			tokenCount(first),
			record({ id: "resp_2", usage: second, thread: total }),
			tokenCount(second, total),
		]);

		expect(rows.map((row) => [row.messageId, row.tokens])).toEqual([
			[
				"resp_1",
				{ input: 600, output: 43, reasoning: 7, cacheRead: 400, cacheWrite: 0 },
			],
			[
				"resp_2",
				{
					input: 1200,
					output: 86,
					reasoning: 14,
					cacheRead: 800,
					cacheWrite: 0,
				},
			],
		]);
	});

	it("splits cache-write tokens out of the input", async () => {
		const rows = await readLines([
			sessionMeta(),
			record({
				usage: usage({
					input_tokens: 100,
					cached_input_tokens: 40,
					cache_write_input_tokens: 60,
					output_tokens: 10,
					reasoning_output_tokens: 5,
					total_tokens: 110,
				}),
			}),
		]);

		expect(rows[0]?.tokens).toEqual({
			input: 0,
			output: 5,
			reasoning: 5,
			cacheRead: 40,
			cacheWrite: 60,
		});
	});

	it("keeps the buckets non-negative when the parts exceed the whole", async () => {
		const rows = await readLines([
			sessionMeta(),
			record({
				usage: usage({
					input_tokens: 10,
					cached_input_tokens: 30,
					cache_write_input_tokens: 5,
					output_tokens: 4,
					reasoning_output_tokens: 9,
				}),
			}),
		]);

		expect(rows[0]?.tokens).toEqual({
			input: 0,
			output: 0,
			reasoning: 4,
			cacheRead: 30,
			cacheWrite: 5,
		});
	});

	it("turns missing, negative and non-numeric buckets into 0", async () => {
		const rows = await readLines([
			sessionMeta(),
			record({
				id: "odd",
				usage: {
					input_tokens: "12",
					cached_input_tokens: -5,
					output_tokens: 8,
					reasoning_output_tokens: null,
				},
			}),
			record({ id: "bare", usage: { output_tokens: 3 } }),
		]);

		expect(rows.find((row) => row.messageId === "odd")?.tokens).toEqual({
			input: 0,
			output: 8,
			reasoning: 0,
			cacheRead: 0,
			cacheWrite: 0,
		});
		expect(rows.find((row) => row.messageId === "bare")?.tokens).toEqual({
			input: 0,
			output: 3,
			reasoning: 0,
			cacheRead: 0,
			cacheWrite: 0,
		});
	});

	it("turns a bucket JSON.parse reads as infinity into 0", async () => {
		// JSON.stringify cannot write 1e999, so the raw line is edited after the fact.
		const raw = record({ usage: usage({ output_tokens: 3 }) }).replace(
			'"output_tokens":3,"reasoning_output_tokens":7,"total_tokens":1050},"turn',
			'"output_tokens":1e999,"reasoning_output_tokens":7,"total_tokens":1050},"turn',
		);
		expect(raw).toContain("1e999");

		const rows = await readLines([sessionMeta(), raw]);

		expect(rows[0]?.tokens).toEqual({
			input: 600,
			output: 0,
			reasoning: 0,
			cacheRead: 400,
			cacheWrite: 0,
		});
	});

	it("counts a response recorded twice once, keeping the fuller usage", async () => {
		const rows = await readLines([
			sessionMeta(),
			record({ id: "dup", usage: usage({ output_tokens: 20 }) }),
			record({ id: "dup", usage: usage({ output_tokens: 90 }) }),
			record({ id: "dup", usage: usage({ output_tokens: 40 }) }),
			record({ id: "other" }),
		]);

		expect(rows.map((row) => row.messageId).sort()).toEqual(["dup", "other"]);
		const dup = rows.find((row) => row.messageId === "dup");
		// 90 output tokens, 7 of them reasoning.
		expect(dup?.tokens).toMatchObject({ output: 83, reasoning: 7 });
	});

	it("keeps the copy with more reasoning when the output is otherwise the same", async () => {
		const rows = await readLines([
			sessionMeta(),
			record({
				id: "dup",
				usage: usage({ output_tokens: 50, reasoning_output_tokens: 7 }),
			}),
			record({
				id: "dup",
				usage: usage({ output_tokens: 60, reasoning_output_tokens: 17 }),
			}),
			record({
				id: "dup",
				usage: usage({ output_tokens: 55, reasoning_output_tokens: 12 }),
			}),
		]);

		// The same 43 plain output tokens in every copy; only the reasoning tokens grew.
		expect(rows).toHaveLength(1);
		expect(rows[0]?.tokens).toMatchObject({ output: 43, reasoning: 17 });
	});

	it("skips a malformed line and still reads the others", async () => {
		const rows = await readLines([
			sessionMeta(),
			record({ id: "before" }),
			'{"timestamp":"2026-03-04T05:06:07.000Z","type":"token_usage_record","payload":{"response_id":"cut-off',
			record({ id: "after" }),
		]);

		expect(rows.map((row) => row.messageId).sort()).toEqual([
			"after",
			"before",
		]);
	});

	it("ignores blank lines, JSON that is not an object, and unknown event types", async () => {
		const rows = await readLines([
			"",
			"null",
			"[]",
			"42",
			sessionMeta(),
			line("some_future_item", { anything: [1, 2, 3] }),
			line("event_msg", { type: "some_future_event", detail: "x" }),
			line("event_msg", "not an object"),
			line("event_msg", null),
			JSON.stringify({ timestamp: TS, type: "event_msg" }),
			JSON.stringify({ no: "type" }),
			"   ",
			record(),
		]);

		expect(rows.map((row) => row.messageId)).toEqual(["resp_1"]);
	});

	it("skips a record with no response id, no usage, no usable timestamp or no model", async () => {
		const noUsage = JSON.parse(record({ id: "no-usage" })) as {
			payload: Record<string, unknown>;
		};
		delete noUsage.payload.usage;

		const rows = await readLines([
			sessionMeta(),
			record({ id: undefined, usage: usage() }).replace(
				'"response_id":"resp_1",',
				"",
			),
			record({ id: "" }),
			JSON.stringify(noUsage),
			record({ id: "bad-time", timestamp: "not a date" }),
			record({ id: "no-time" }).replace(`"timestamp":"${TS}",`, ""),
			record({ id: "no-model", model: undefined }),
			record({ id: "kept", model: "gpt-5" }),
		]);

		expect(rows.map((row) => row.messageId)).toEqual(["kept"]);
	});

	it("skips a response that reported no usage at all", async () => {
		const rows = await readLines([
			sessionMeta(),
			record({
				id: "empty",
				usage: usage({
					input_tokens: 0,
					cached_input_tokens: 0,
					output_tokens: 0,
					reasoning_output_tokens: 0,
				}),
			}),
			record({ id: "full" }),
		]);

		expect(rows.map((row) => row.messageId)).toEqual(["full"]);
	});

	it("takes the model off the record, else off the latest turn_context", async () => {
		const rows = await readLines([
			sessionMeta(),
			turnContext("gpt-5.1"),
			record({ id: "own", model: "gpt-4o-mini" }),
			record({ id: "inherited", model: undefined }),
			record({ id: "empty", model: "" }),
			turnContext(""),
			record({ id: "still", model: undefined }),
			turnContext("gpt-5"),
			record({ id: "later", model: undefined }),
		]);

		expect(rows.map((row) => [row.messageId, row.model])).toEqual([
			["own", "gpt-4o-mini"],
			["inherited", "gpt-5.1"],
			["empty", "gpt-5.1"],
			["still", "gpt-5.1"],
			["later", "gpt-5"],
		]);
	});

	it("takes the provider from session_meta, and assumes openai without one", async () => {
		const azure = await readLines([
			sessionMeta({ model_provider: "azure" }),
			record(),
		]);
		const empty = await readLines([
			sessionMeta({ model_provider: "" }),
			record(),
		]);
		const absent = await readLines([record()]);

		expect(azure[0]?.provider).toBe("azure");
		expect(empty[0]?.provider).toBe("openai");
		expect(absent[0]?.provider).toBe("openai");
	});

	it("takes the session id from session_meta, else from the file name", async () => {
		const withMeta = await readLines([
			sessionMeta({ id: "meta-id", session_id: undefined }),
			record(),
		]);
		const without = await readLines([record()], "from-file-name");
		const emptyId = await readLines(
			[sessionMeta({ id: "", session_id: undefined }), record()],
			"fallback",
		);

		expect(withMeta[0]?.sessionId).toBe("meta-id");
		expect(without[0]?.sessionId).toBe(
			"rollout-2026-03-04T05-06-07-from-file-name",
		);
		expect(emptyId[0]?.sessionId).toBe("rollout-2026-03-04T05-06-07-fallback");
	});

	it("counts a sub-agent thread's rows in the session that started it", async () => {
		const subagent = await readLines(
			[
				sessionMeta({
					id: "T2",
					session_id: "S1",
					parent_thread_id: "T1",
					thread_source: "subagent",
				}),
				record(),
			],
			"sub",
		);

		expect(subagent.map((row) => row.sessionId)).toEqual(["S1"]);
	});

	it("takes the thread's id when session_meta has no session_id, or one that is empty or not a string", async () => {
		const missing = await readLines(
			[sessionMeta({ id: "T2", session_id: undefined }), record()],
			"missing",
		);
		const empty = await readLines(
			[sessionMeta({ id: "T2", session_id: "" }), record()],
			"empty",
		);
		const number = await readLines(
			[sessionMeta({ id: "T2", session_id: 7 }), record()],
			"number",
		);
		const noMeta = await readLines([record()], "no-meta");

		expect(missing[0]?.sessionId).toBe("T2");
		expect(empty[0]?.sessionId).toBe("T2");
		expect(number[0]?.sessionId).toBe("T2");
		expect(noMeta[0]?.sessionId).toBe("rollout-2026-03-04T05-06-07-no-meta");
	});

	it("takes the file name when session_meta has neither an id nor a session_id", async () => {
		const rows = await readLines(
			[sessionMeta({ id: undefined, session_id: undefined }), record()],
			"nameless",
		);

		expect(rows[0]?.sessionId).toBe("rollout-2026-03-04T05-06-07-nameless");
	});

	it("uses the first session_meta only: a forked or resumed file may repeat it", async () => {
		const rows = await readLines([
			sessionMeta({
				id: "first",
				session_id: "first",
				model_provider: "openai",
			}),
			sessionMeta({
				id: "second",
				session_id: "second",
				model_provider: "azure",
			}),
			record(),
		]);

		expect(rows[0]).toMatchObject({ sessionId: "first", provider: "openai" });
	});

	it("rejects when the rollout cannot be read", async () => {
		const home = await isolatedHome();

		await expect(
			codexSource.read({
				source: "codex",
				path: join(home, "missing.jsonl"),
			}),
		).rejects.toThrow(/ENOENT/);
	});
});

describe("codexSource.read: rollouts without token_usage_record (older Codex)", () => {
	it("reads the latest response's usage off each token_count, not the running total", async () => {
		const first = usage({ total_tokens: 1050 });
		const second = usage({
			input_tokens: 2000,
			cached_input_tokens: 800,
			output_tokens: 100,
			reasoning_output_tokens: 14,
			total_tokens: 2100,
		});
		const total = usage({
			input_tokens: 3000,
			cached_input_tokens: 1200,
			output_tokens: 150,
			reasoning_output_tokens: 21,
			total_tokens: 3150,
		});

		const rows = await readLines([
			sessionMeta({ model_provider: "openai" }),
			turnContext("gpt-5"),
			tokenCount(first, first, "2026-03-04T05:06:07.000Z"),
			tokenCount(second, total, "2026-03-04T05:06:09.000Z"),
		]);

		expect(rows).toHaveLength(2);
		expect(rows.map((row) => row.tokens)).toEqual([
			{ input: 600, output: 43, reasoning: 7, cacheRead: 400, cacheWrite: 0 },
			{ input: 1200, output: 86, reasoning: 14, cacheRead: 800, cacheWrite: 0 },
		]);
		expect(rows.map((row) => row.timestamp)).toEqual([
			new Date("2026-03-04T05:06:07.000Z"),
			new Date("2026-03-04T05:06:09.000Z"),
		]);
		expect(rows.every((row) => row.model === "gpt-5")).toBe(true);
		expect(rows.every((row) => row.sessionId === THREAD)).toBe(true);
	});

	it("gives the same response the same id in a forked rollout whose copied lines have new timestamps", async () => {
		const first = usage();
		const total = usage({ input_tokens: 3000, total_tokens: 3050 });
		const parent = [
			sessionMeta(),
			turnContext(),
			tokenCount(first, first, "2026-03-04T05:06:07.000Z"),
			tokenCount(first, total, "2026-03-04T05:06:09.000Z"),
		];
		// A fork starts with its own session_meta, then carries the parent's lines, session_meta
		// included, rewritten with the time of the fork.
		const fork = [
			sessionMeta({ id: "fork" }, "2026-03-05T00:00:00.000Z"),
			sessionMeta({}, "2026-03-05T00:00:00.500Z"),
			turnContext(),
			tokenCount(first, first, "2026-03-05T00:00:01.000Z"),
			tokenCount(first, total, "2026-03-05T00:00:02.000Z"),
		];

		const one = await readLines(parent, "one");
		const two = await readLines(fork, "two");

		expect(new Set(one.map((row) => row.messageId)).size).toBe(2);
		expect(two.map((row) => row.messageId)).toEqual(
			one.map((row) => row.messageId),
		);
		expect(dedupeRows([...one, ...two])).toHaveLength(2);
	});

	it("builds an older sub-agent rollout's response ids from the thread id, not the session", async () => {
		const only = usage();
		const lines = (id: string) => [
			sessionMeta({ id, session_id: "S1", parent_thread_id: "T1" }),
			turnContext(),
			tokenCount(only, only, "2026-03-04T05:06:07.000Z"),
		];

		const a = await readLines(lines("T2"), "a");
		const b = await readLines(lines("T3"), "b");

		expect(a.map((row) => row.sessionId)).toEqual(["S1"]);
		expect(b.map((row) => row.sessionId)).toEqual(["S1"]);
		expect(a[0]?.messageId).toMatch(/^legacy:T2:/);
		expect(b[0]?.messageId).toMatch(/^legacy:T3:/);
		// Two threads of one session with identical usage are two responses, not one.
		expect(dedupeRows([...a, ...b])).toHaveLength(2);
	});

	it("counts two different sessions whose token_counts carry identical usage", async () => {
		const only = usage();
		const lines = (id: string) => [
			sessionMeta({ id }),
			turnContext(),
			tokenCount(only, only, "2026-03-04T05:06:07.000Z"),
		];

		const a = await readLines(lines("thread-a"), "a");
		const b = await readLines(lines("thread-b"), "b");

		expect(a[0]?.messageId).not.toBe(b[0]?.messageId);
		expect(dedupeRows([...a, ...b])).toHaveLength(2);
	});

	it("builds the id from the session, running total and model, not from the line's time", async () => {
		const only = usage();
		const at = (timestamp: string, model: string) => [
			sessionMeta(),
			turnContext(model),
			tokenCount(only, only, timestamp),
		];

		const base = await readLines(at("2026-03-04T05:06:07.000Z", "gpt-5"));
		const later = await readLines(at("2026-03-09T01:02:03.000Z", "gpt-5"));
		const other = await readLines(at("2026-03-04T05:06:07.000Z", "gpt-5.1"));

		expect(later[0]?.messageId).toBe(base[0]?.messageId);
		expect(other[0]?.messageId).not.toBe(base[0]?.messageId);
	});

	it("counts a token_count written again with the same totals once", async () => {
		const only = usage();

		const rows = await readLines([
			sessionMeta(),
			turnContext(),
			tokenCount(only, only, "2026-03-04T05:06:07.000Z"),
			tokenCount(only, only, "2026-03-04T05:06:08.000Z"),
			tokenCount(only, only, "2026-03-04T05:06:09.000Z"),
		]);

		expect(rows).toHaveLength(1);
		expect(rows[0]?.timestamp).toEqual(new Date("2026-03-04T05:06:07.000Z"));
	});

	it("skips a token_count that holds no info, no usage, no model or a bad timestamp", async () => {
		const only = usage();
		const rows = await readLines([
			sessionMeta(),
			turnContext(),
			line("event_msg", { type: "token_count", info: null, rate_limits: {} }),
			line("event_msg", { type: "token_count" }),
			line("event_msg", { type: "token_count", info: "nope" }),
			line("event_msg", {
				type: "token_count",
				info: { last_token_usage: only },
			}),
			line("event_msg", {
				type: "token_count",
				info: { total_token_usage: only },
			}),
			tokenCount(only, only, "not a date"),
		]);
		const noModel = await readLines([
			sessionMeta(),
			tokenCount(only, only, "2026-03-04T05:06:07.000Z"),
		]);

		expect(rows).toEqual([]);
		expect(noModel).toEqual([]);
	});

	it("skips a token_count whose latest response used no tokens", async () => {
		const zero = usage({
			input_tokens: 0,
			cached_input_tokens: 0,
			output_tokens: 0,
			reasoning_output_tokens: 0,
			total_tokens: 0,
		});

		const rows = await readLines([
			sessionMeta(),
			turnContext(),
			tokenCount(zero, usage()),
		]);

		expect(rows).toEqual([]);
	});

	it("does not count the token_count that follows a token_usage_record, nor its repeats, but counts older ones in the same file", async () => {
		const old = usage({
			input_tokens: 500,
			cached_input_tokens: 0,
			total_tokens: 550,
		});
		const fresh = usage();
		const total = usage({
			input_tokens: 1500,
			cached_input_tokens: 400,
			total_tokens: 1550,
		});

		const rows = await readLines([
			sessionMeta(),
			turnContext(),
			// A rollout begun by an older Codex, then resumed by this one.
			tokenCount(old, old, "2026-03-04T05:06:01.000Z"),
			record({
				id: "resp_new",
				usage: fresh,
				thread: total,
				timestamp: "2026-03-04T05:06:07.000Z",
			}),
			tokenCount(fresh, total, "2026-03-04T05:06:07.100Z"),
			tokenCount(fresh, total, "2026-03-04T05:06:08.000Z"),
		]);

		expect(rows.map((row) => row.tokens.input + row.tokens.cacheRead)).toEqual([
			500, 1000,
		]);
		expect(rows[1]?.messageId).toBe("resp_new");
	});
});

describe("codexSource.read: pairing a token_usage_record with its token_count", () => {
	const fresh = usage();
	const total = usage({
		input_tokens: 1500,
		cached_input_tokens: 400,
		total_tokens: 1550,
	});

	// A record that carries no thread_token_usage, so only its position pairs it with its count.
	function recordWithoutTotal(options: RecordOptions = {}): string {
		const parsed = JSON.parse(record(options)) as {
			payload: Record<string, unknown>;
		};
		delete parsed.payload.thread_token_usage;
		return JSON.stringify(parsed);
	}

	it("falls back to the token_count when the record has no usable response id", async () => {
		const rows = await readLines([
			sessionMeta(),
			turnContext(),
			record({ id: "" }),
			tokenCount(fresh, total, "2026-03-04T05:06:08.000Z"),
			record({ id: 7 }),
			tokenCount(
				fresh,
				usage({ input_tokens: 2000 }),
				"2026-03-04T05:06:09.000Z",
			),
		]);

		expect(rows).toHaveLength(2);
		expect(rows.map((row) => row.timestamp)).toEqual([
			new Date("2026-03-04T05:06:08.000Z"),
			new Date("2026-03-04T05:06:09.000Z"),
		]);
	});

	it("falls back to the token_count when the record has no usage", async () => {
		const noUsage = JSON.parse(record({ id: "no-usage" })) as {
			payload: Record<string, unknown>;
		};
		delete noUsage.payload.usage;

		const rows = await readLines([
			sessionMeta(),
			turnContext(),
			JSON.stringify(noUsage),
			tokenCount(fresh, total),
		]);

		expect(rows).toHaveLength(1);
		expect(rows.map((row) => row.timestamp)).toEqual([new Date(TS)]);
	});

	it("does not let a token_count without info use up the pairing", async () => {
		const rows = await readLines([
			sessionMeta(),
			turnContext(),
			recordWithoutTotal({ id: "resp_new", usage: fresh, thread: total }),
			line("event_msg", { type: "token_count", info: null, rate_limits: {} }),
			tokenCount(fresh, total),
		]);

		expect(rows.map((row) => row.messageId)).toEqual(["resp_new"]);
	});

	it("does not let a stale token_count use up the pairing", async () => {
		const old = usage({
			input_tokens: 500,
			cached_input_tokens: 0,
			total_tokens: 550,
		});

		const rows = await readLines([
			sessionMeta(),
			turnContext(),
			tokenCount(old, old, "2026-03-04T05:06:01.000Z"),
			recordWithoutTotal({ id: "resp_new", usage: fresh, thread: total }),
			// The previous total written again between the record and its own count.
			tokenCount(old, old, "2026-03-04T05:06:07.000Z"),
			tokenCount(fresh, total, "2026-03-04T05:06:08.000Z"),
		]);

		expect(rows).toHaveLength(2);
		expect(rows[1]?.messageId).toBe("resp_new");
	});

	it("recognizes a token_count by the record's thread total when records and counts interleave", async () => {
		const second = usage({ input_tokens: 2000, total_tokens: 2050 });
		const both = usage({
			input_tokens: 3000,
			cached_input_tokens: 800,
			total_tokens: 3050,
		});

		const rows = await readLines([
			sessionMeta(),
			turnContext(),
			record({ id: "resp_1", usage: fresh }),
			record({ id: "resp_2", usage: second, thread: both }),
			tokenCount(fresh, fresh),
			tokenCount(second, both),
		]);

		expect(rows.map((row) => row.messageId)).toEqual(["resp_1", "resp_2"]);
	});

	it("keeps a count with a new total and no record of its own after a record whose count repeated the thread total", async () => {
		const second = usage({ input_tokens: 2000, total_tokens: 2050 });
		const both = usage({
			input_tokens: 3000,
			cached_input_tokens: 800,
			total_tokens: 3050,
		});

		const rows = await readLines([
			sessionMeta(),
			turnContext(),
			record({ id: "resp_1", usage: fresh, thread: total }),
			tokenCount(fresh, total, "2026-03-04T05:06:07.100Z"),
			// A rollout resumed by an older Codex: a count with no record of its own.
			tokenCount(second, both, "2026-03-04T05:06:09.000Z"),
		]);

		expect(rows).toHaveLength(2);
		expect(rows[0]?.messageId).toBe("resp_1");
		expect(rows[1]?.timestamp).toEqual(new Date("2026-03-04T05:06:09.000Z"));
	});

	it("pairs a record that has no thread total with the next count", async () => {
		const rows = await readLines([
			sessionMeta(),
			turnContext(),
			recordWithoutTotal({ id: "resp_1", usage: fresh, thread: total }),
			tokenCount(fresh, total),
		]);

		expect(rows.map((row) => row.messageId)).toEqual(["resp_1"]);
	});

	it("does not take a thread total off a record that produced no row", async () => {
		const rows = await readLines([
			sessionMeta(),
			turnContext(),
			record({ id: "", usage: fresh, thread: total }),
			tokenCount(fresh, total),
		]);

		expect(rows).toHaveLength(1);
	});
});

describe("codexSource.read: tools", () => {
	// A read of `lines`, as [response id, tool names the response called].
	async function toolsOf(lines: string[]) {
		const rows = await readLines(lines);
		return rows.map((row) => [row.messageId, row.toolCalls]);
	}

	it("gives each response the calls recorded since the one before it, one entry per call", async () => {
		expect(
			await toolsOf([
				sessionMeta(),
				turnContext(),
				toolCall("function_call", { name: "shell" }),
				toolCall("function_call", { name: "shell" }),
				toolCall("function_call", { name: "update_plan" }),
				record({ id: "resp_1" }),
				tokenCount(usage()),
				messageLine(),
				record({
					id: "resp_2",
					usage: usage({ total_tokens: 2000 }),
					thread: usage({ total_tokens: 2000 }),
				}),
			]),
		).toEqual([
			["resp_1", ["shell", "shell", "update_plan"]],
			["resp_2", undefined],
		]);
	});

	it("names custom tools, local shell and web search calls, and ignores items that are not calls", async () => {
		expect(
			await toolsOf([
				sessionMeta(),
				toolCall("custom_tool_call", { name: "apply_patch" }),
				toolCall("local_shell_call"),
				toolCall("web_search_call"),
				toolCall("function_call_output", { name: "shell" }),
				toolCall("reasoning", { name: "shell" }),
				messageLine(),
				record({ id: "resp_1" }),
			]),
		).toEqual([["resp_1", ["apply_patch", "local_shell", "web_search"]]]);
	});

	it("skips a named call with no usable name, and a response_item with no type", async () => {
		expect(
			await toolsOf([
				sessionMeta(),
				toolCall("function_call"),
				toolCall("function_call", { name: "" }),
				toolCall("custom_tool_call", { name: 7 }),
				line("response_item", { name: "shell" }),
				record({ id: "resp_1" }),
			]),
		).toEqual([["resp_1", undefined]]);
	});

	it("flags every row as coming from a source that records tools, with no calls when none were made", async () => {
		const rows = await readLines([sessionMeta(), record()]);
		expect(rows[0]?.toolsReported).toBe(true);
		expect(rows[0]?.toolCalls).toBeUndefined();
	});

	it("does not hand the calls before a record that made no row to the response after it", async () => {
		expect(
			await toolsOf([
				sessionMeta(),
				toolCall("function_call", { name: "dropped" }),
				// No usage at all: no row, and its calls go with it.
				record({
					id: "resp_empty",
					usage: usage({
						input_tokens: 0,
						cached_input_tokens: 0,
						output_tokens: 0,
						reasoning_output_tokens: 0,
					}),
				}),
				toolCall("function_call", { name: "kept" }),
				record({
					id: "resp_2",
					usage: usage({ total_tokens: 2000 }),
					thread: usage({ total_tokens: 2000 }),
				}),
			]),
		).toEqual([["resp_2", ["kept"]]]);
	});

	it("gives a legacy token_count the calls of the record before it that made no row", async () => {
		expect(
			await toolsOf([
				sessionMeta(),
				turnContext(),
				toolCall("function_call", { name: "shell" }),
				// An empty response id makes no row, so its token_count is read as a legacy one.
				record({ id: "" }),
				tokenCount(usage()),
			]),
		).toEqual([[expect.stringContaining("legacy:"), ["shell"]]]);
	});

	it("keeps the calls of a record that made no row through a repeated token_count, for the legacy one after it", async () => {
		const old = usage({ input_tokens: 900 });
		expect(
			await toolsOf([
				sessionMeta(),
				turnContext(),
				tokenCount(old, old),
				toolCall("function_call", { name: "shell" }),
				record({ id: "" }),
				// The same total again is a stale repeat, not the response the calls belong to.
				tokenCount(old, old),
				tokenCount(usage(), usage()),
			]),
		).toEqual([
			[expect.stringContaining("legacy:"), undefined],
			[expect.stringContaining("legacy:"), ["shell"]],
		]);
	});

	it("does not hand the calls of a record that made a row to the legacy token_count after it", async () => {
		const first = usage();
		const second = usage({ input_tokens: 2000 });
		expect(
			await toolsOf([
				sessionMeta(),
				turnContext(),
				toolCall("function_call", { name: "shell" }),
				record({ id: "resp_1", usage: first, thread: first }),
				tokenCount(first, first),
				tokenCount(usage({ total_tokens: 950 }), second),
			]),
		).toEqual([
			["resp_1", ["shell"]],
			[expect.stringContaining("legacy:"), undefined],
		]);
	});

	it("hands the calls of a record that made no row to one legacy token_count only", async () => {
		const later = usage({ input_tokens: 2000 });
		expect(
			await toolsOf([
				sessionMeta(),
				turnContext(),
				toolCall("function_call", { name: "shell" }),
				record({ id: "" }),
				tokenCount(usage(), usage()),
				tokenCount(usage({ total_tokens: 950 }), later),
			]),
		).toEqual([
			[expect.stringContaining("legacy:"), ["shell"]],
			[expect.stringContaining("legacy:"), undefined],
		]);
	});

	it("does not hand the calls of a record that made no row to a legacy token_count after a turn_context", async () => {
		expect(
			await toolsOf([
				sessionMeta(),
				turnContext(),
				toolCall("function_call", { name: "shell" }),
				record({ id: "" }),
				turnContext(),
				tokenCount(usage()),
			]),
		).toEqual([[expect.stringContaining("legacy:"), undefined]]);
	});

	it("does not hand the calls of a record that made no row to a legacy token_count after a session_meta", async () => {
		expect(
			await toolsOf([
				sessionMeta(),
				turnContext(),
				toolCall("function_call", { name: "shell" }),
				record({ id: "" }),
				sessionMeta({ id: "x" }),
				tokenCount(usage()),
			]),
		).toEqual([[expect.stringContaining("legacy:"), undefined]]);
	});

	it("does not hand calls left without a usage record to the response after the next turn begins", async () => {
		expect(
			await toolsOf([
				sessionMeta(),
				turnContext(),
				toolCall("function_call", { name: "shell" }),
				line("event_msg", { type: "turn_aborted", reason: "interrupted" }),
				turnContext(),
				record({ id: "resp_2" }),
			]),
		).toEqual([["resp_2", undefined]]);
	});

	it("does not hand calls left without a usage record to the first response after a later session_meta", async () => {
		expect(
			await toolsOf([
				sessionMeta({ id: "parent" }),
				toolCall("function_call", { name: "shell" }),
				sessionMeta({ id: "fork" }),
				record({ id: "resp_2" }),
			]),
		).toEqual([["resp_2", undefined]]);
	});

	it("leaves calls with no usage record after them out of every row", async () => {
		expect(
			await toolsOf([
				sessionMeta(),
				record({ id: "resp_1" }),
				toolCall("function_call", { name: "unfinished" }),
			]),
		).toEqual([["resp_1", undefined]]);
	});

	it("attaches the calls to a response from an older rollout that has only token_count lines", async () => {
		const first = usage({ total_tokens: 1050 });
		const total = usage({
			input_tokens: 3000,
			cached_input_tokens: 1200,
			output_tokens: 150,
			reasoning_output_tokens: 21,
			total_tokens: 3150,
		});
		const rows = await readLines([
			sessionMeta(),
			turnContext(),
			toolCall("function_call", { name: "shell" }),
			tokenCount(first, first),
			// The same total written again is the same response: no second row, and the call after it
			// goes to the next response.
			tokenCount(first, first),
			toolCall("function_call", { name: "apply_patch" }),
			tokenCount(usage({ total_tokens: 2100 }), total),
		]);
		expect(rows.map((row) => row.toolCalls)).toEqual([
			["shell"],
			["apply_patch"],
		]);
		expect(rows.every((row) => row.toolsReported === true)).toBe(true);
	});

	it("never carries what the model sent a tool, or anything but its name, into a row", async () => {
		const rows = await readLines([
			sessionMeta(),
			toolCall("function_call", { name: "shell" }),
			toolCall("custom_tool_call", { name: "apply_patch" }),
			toolCall("local_shell_call"),
			record(),
		]);
		expect(rows[0]?.toolCalls).toEqual(["shell", "apply_patch", "local_shell"]);
		expect(JSON.stringify(rows)).not.toContain("SECRET");
	});
});

describe("codexSource.read: compressed rollouts", () => {
	async function readCompressed(content: Buffer) {
		const home = await isolatedHome();
		vi.stubEnv("CODEX_HOME", home);
		const dir = join(home, "sessions", "2026", "03", "04");
		await mkdir(dir, { recursive: true });
		const path = join(dir, `rollout-2026-03-04T05-06-07-${THREAD}.jsonl.zst`);
		await writeFile(path, content);
		return codexSource.read({ source: "codex", path });
	}

	it("reads a rollout Codex compressed with zstd", async () => {
		const text = `${[sessionMeta(), record()].join("\n")}\n`;

		const rows = await readCompressed(zstdCompressSync(Buffer.from(text)));

		expect(rows.map((row) => row.messageId)).toEqual(["resp_1"]);
		expect(rows[0]?.sessionId).toBe(THREAD);
	});

	it("names the session after the file with the compressed suffix dropped", async () => {
		const text = `${record()}\n`;

		const rows = await readCompressed(zstdCompressSync(Buffer.from(text)));

		expect(rows[0]?.sessionId).toBe(`rollout-2026-03-04T05-06-07-${THREAD}`);
	});

	it("rejects a rollout that is not valid zstd", async () => {
		await expect(readCompressed(Buffer.from("not zstd"))).rejects.toMatchObject(
			{
				code: "ZSTD_error_prefix_unknown",
			},
		);
	});
});

describe("codexSource.read: streamed rollouts", () => {
	// A rollout is read a chunk at a time, one line parsed and dropped before the next, so a line
	// or a character can be cut by a chunk boundary, and a line too long to hold is passed over like
	// one that is not JSON. The chunk size is the second argument of read().
	const MAX_LINE_BYTES = 64 * 1024 * 1024;

	// A token_usage_record with a field the reader never looks at.
	function recordNoting(notes: string, options: RecordOptions = {}): string {
		return JSON.stringify({
			...JSON.parse(record(options)),
			ignored: { notes },
		});
	}

	// A folder name of about 72 KB of 2-, 3- and 4-byte characters: a line far longer than any one
	// piece the decompressor hands out, with a multi-byte run in a field the reader keeps.
	const CWD = `/work/${"é€😀".repeat(8000)}`;

	// About 80 KB of emoji at four byte offsets, in a field the reader ignores.
	const NOTES = [0, 1, 2, 3]
		.map((n) => `${"a".repeat(n)}${"😀".repeat(5000)}é€`)
		.join(" ");

	const twoResponses = () => [
		sessionMeta(),
		line("turn_context", {
			turn_id: "turn-1",
			cwd: CWD,
			model: "gpt-5",
		}),
		record({ id: "resp_1" }),
		recordNoting(NOTES, {
			id: "resp_2",
			usage: usage({ output_tokens: 60 }),
			thread: usage({ output_tokens: 110, total_tokens: 1110 }),
		}),
	];

	it("gives a zstd-compressed rollout read in 16-byte chunks the rows of the plain one read whole", async () => {
		const home = await isolatedHome();
		vi.stubEnv("CODEX_HOME", home);
		const plain = await writeRollout(home, "plain", twoResponses());
		const compressed = await writeArchived(
			home,
			"packed",
			twoResponses(),
			true,
		);

		const expected = await codexSource.read({ source: "codex", path: plain });
		const chunked = await codexSource.read(
			{ source: "codex", path: compressed },
			{ chunkSize: 16 },
		);

		expect(expected.map((row) => row.messageId)).toEqual(["resp_1", "resp_2"]);
		expect(expected[1]?.tokens.output).toBe(53);
		expect(expected.map((row) => row.project)).toEqual([CWD, CWD]);
		expect(chunked).toEqual(expected);
	});

	it("reads a rollout whose session_meta comes after its first token_usage_record as it always has, in 16-byte chunks", async () => {
		const home = await isolatedHome();
		vi.stubEnv("CODEX_HOME", home);
		const path = await writeRollout(home, "late-meta", [
			turnContext(),
			record({ id: "resp_1" }),
			sessionMeta({
				id: "late-thread",
				session_id: "late-thread",
				model_provider: "azure",
				cwd: "/late",
			}),
			record({ id: "resp_2" }),
		]);

		const rows = await codexSource.read(
			{ source: "codex", path },
			{ chunkSize: 16 },
		);

		expect(
			rows.map((row) => [row.messageId, row.sessionId, row.provider]),
		).toEqual([
			["resp_1", "late-thread", "azure"],
			["resp_2", "late-thread", "azure"],
		]);
		// The session and provider come from the first session_meta wherever it sits; the folder is
		// the latest one seen so far, so the first response keeps its turn_context's.
		expect(rows.map((row) => row.project)).toEqual(["/work", "/late"]);
	});

	it("keeps an older-format token_count's id in its thread's scope when the session_meta comes after it", async () => {
		const only = usage();
		const meta = () =>
			sessionMeta({
				id: "late-thread",
				session_id: "late-session",
				model_provider: "azure",
			});

		const first = await readLines([meta(), turnContext(), tokenCount(only)]);
		const late = await readLines(
			[turnContext(), tokenCount(only), meta()],
			"late",
		);

		expect(first[0]?.messageId).toMatch(/^legacy:late-thread:/);
		expect(late.map((row) => row.messageId)).toEqual(
			first.map((row) => row.messageId),
		);
		// The ids stay in the thread's scope; the rows belong to the session that started it.
		expect(late.map((row) => row.sessionId)).toEqual(["late-session"]);
		expect(late.map((row) => row.provider)).toEqual(["azure"]);
	});

	it("passes over a line longer than 64 MiB like one that is not JSON, and reads the rest", async () => {
		const home = await isolatedHome();
		vi.stubEnv("CODEX_HOME", home);
		const path = await writeRollout(home, "huge", [
			sessionMeta(),
			turnContext(),
			record({ id: "before" }),
			recordNoting("x".repeat(MAX_LINE_BYTES + 1), { id: "huge" }),
			"not json",
			record({
				id: "after",
				usage: usage({ output_tokens: 70 }),
				thread: usage({ output_tokens: 120, total_tokens: 1120 }),
			}),
		]);

		const rows = await codexSource.read({ source: "codex", path });

		expect(rows.map((row) => row.messageId)).toEqual(["before", "after"]);
	});
});

describe("codexSource.read: pricing", () => {
	it("prices a row at the model's own rates, input net of the cached tokens", async () => {
		const M = 1_000_000;
		const rows = await readLines([
			sessionMeta(),
			record({
				model: "gpt-5",
				usage: usage({
					input_tokens: M,
					cached_input_tokens: M / 2,
					output_tokens: 0,
					reasoning_output_tokens: 0,
				}),
			}),
		]);

		const [row] = await price(rows, {
			cacheDir: await newCacheDir(),
			fetch: fakeFetch(LITELLM_FIXTURE),
			warn: () => {},
		});

		expect(row).toMatchObject({ provider: "openai", unpriced: false });
		// 0.5M uncached at $1.25 per M plus 0.5M cached at $0.125 per M.
		expect(row?.notionalCost).toBeCloseTo(0.5 * 1.25 + 0.5 * 0.125, 9);
	});
});

describe("codexSource.read: sub-agent threads", () => {
	it("sums a root thread and its sub-agent thread into one session of five responses, costing the five rows' sum", async () => {
		const home = await isolatedHome();
		vi.stubEnv("CODEX_HOME", home);
		const root = [
			sessionMeta({ id: "S1", session_id: "S1" }),
			record({ id: "resp_r1" }),
			record({ id: "resp_r2", usage: usage({ input_tokens: 2000 }) }),
		];
		const sub = [
			sessionMeta({
				id: "T2",
				session_id: "S1",
				parent_thread_id: "S1",
				thread_source: "subagent",
			}),
			record({ id: "resp_s1" }),
			record({ id: "resp_s2", usage: usage({ input_tokens: 3000 }) }),
			record({ id: "resp_s3", usage: usage({ output_tokens: 500 }) }),
		];
		await writeRollout(home, "S1", root);
		await writeRollout(home, "T2", sub);

		const combined = combineSources([codexSource]);
		const handles = await combined.discover();
		const rows = (
			await Promise.all(handles.map((handle) => combined.read(handle)))
		).flat();
		const priced = await price(rows, {
			cacheDir: await newCacheDir(),
			fetch: fakeFetch(LITELLM_FIXTURE),
			warn: () => {},
		});
		const sessions = aggregateSessions(
			priced,
			3,
			new Date("2026-03-05T12:00:00.000Z"),
		);

		expect(rows).toHaveLength(5);
		expect(sessions).toHaveLength(1);
		expect(sessions[0]).toMatchObject({ sessionId: "S1", responses: 5 });
		const sum = priced.reduce((total, row) => total + row.notionalCost, 0);
		expect(sum).toBeGreaterThan(0);
		expect(sessions[0]?.notionalCost).toBeCloseTo(sum, 9);
		expect(sessions[0]?.models.map((model) => model.responses)).toEqual([5]);
	});
});

describe("codexSource through runCli", () => {
	const FILES = new Map<string, StaticFile>([
		[
			"/index.html",
			{ contentType: "text/html; charset=utf-8", body: Buffer.from("<html>") },
		],
	]);

	// Drives the real discover/read of the Codex source through runCli, with the rest faked.
	async function runOver(codexHome: string) {
		vi.stubEnv("CODEX_HOME", codexHome);
		const combined = combineSources([codexSource]);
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

	it("counts a response once when a forked session copied it into a second rollout", async () => {
		const home = await isolatedHome();
		const today = new Date().toISOString();
		await writeRollout(home, "original", [
			sessionMeta({ id: "original" }),
			record({ id: "resp_a", timestamp: today }),
			record({ id: "resp_b", timestamp: today }),
		]);
		await writeRollout(home, "fork", [
			sessionMeta({ id: "fork" }),
			record({ id: "resp_b", timestamp: today }),
			record({ id: "resp_c", timestamp: today }),
		]);

		const { code, scanned, data } = await runOver(home);

		expect(code).toBe(EXIT_OK);
		expect(scanned).toBe(3);
		const days = (JSON.parse(data) as { days: { responses: number }[] }).days;
		expect(days.reduce((n, day) => n + day.responses, 0)).toBe(3);
	});

	it("counts a response once when its rollout is in both sessions and archived_sessions", async () => {
		const home = await isolatedHome();
		const today = new Date().toISOString();
		const lines = [
			sessionMeta({ id: "moved" }),
			record({ id: "resp_a", timestamp: today }),
			record({ id: "resp_b", timestamp: today }),
		];
		await writeRollout(home, "moved", lines);
		await writeArchived(home, "moved", lines);
		await writeArchived(
			home,
			"gone",
			[sessionMeta({ id: "gone" }), record({ id: "resp_c", timestamp: today })],
			true,
		);

		const { code, scanned, data } = await runOver(home);

		expect(code).toBe(EXIT_OK);
		expect(scanned).toBe(3);
		const days = (JSON.parse(data) as { days: { responses: number }[] }).days;
		expect(days.reduce((n, day) => n + day.responses, 0)).toBe(3);
	});

	it("serves the share of responses that called a tool and each tool's calls, never what was sent to it", async () => {
		const home = await isolatedHome();
		const today = new Date().toISOString();
		await writeRollout(home, "original", [
			sessionMeta({ id: "original" }),
			toolCall("function_call", { name: "shell" }),
			toolCall("function_call", { name: "shell" }),
			record({ id: "resp_a", timestamp: today }),
			record({
				id: "resp_b",
				timestamp: today,
				usage: usage({ total_tokens: 2000 }),
				thread: usage({ input_tokens: 5000 }),
			}),
		]);

		const { data } = await runOver(home);

		expect(JSON.parse(data).efficiency).toMatchObject({
			responses: 2,
			toolReportingResponses: 2,
			toolUsingResponses: 1,
			toolCalls: [{ tool: "shell", calls: 2 }],
		});
		expect(data).not.toContain("SECRET");
	});
});
