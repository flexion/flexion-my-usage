import { mkdir, mkdtemp, rm } from "node:fs/promises";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { fileURLToPath } from "node:url";
import { beforeAll, describe, expect, it, vi } from "vitest";
import { combineSources } from "./combine.js";
import { opencodeSource } from "./opencode.js";
import type { NormalizedUsageRow, SourceHandle, UsageSource } from "./types.js";

const FIXTURE_ROOT = join(
	fileURLToPath(new URL("../../", import.meta.url)),
	"node_modules",
	".cache",
	"my-usage-tests",
);

beforeAll(async () => {
	await mkdir(FIXTURE_ROOT, { recursive: true });
});

// The upstream opencode schema that holds both V1 (`message`) and V2 (`session_message`) rows;
// the same shape opencode.test.ts builds its databases from.
const MIXED_DDL = `
  CREATE TABLE session (
    id text PRIMARY KEY, project_id text NOT NULL, slug text NOT NULL, directory text NOT NULL,
    title text NOT NULL, version text NOT NULL, time_created integer NOT NULL, time_updated integer NOT NULL
  );
  CREATE TABLE message (
    id text PRIMARY KEY, session_id text NOT NULL, time_created integer NOT NULL,
    time_updated integer NOT NULL, data text NOT NULL
  );
  CREATE TABLE session_message (
    id text PRIMARY KEY, session_id text NOT NULL, type text NOT NULL,
    time_created integer NOT NULL, time_updated integer NOT NULL, data text NOT NULL
  );
`;

function row(source: string, messageId: string): NormalizedUsageRow {
	return {
		source,
		provider: "p",
		model: "m",
		timestamp: new Date("2026-01-01T00:00:00Z"),
		sessionId: "s",
		messageId,
		tokens: { input: 1, output: 1, reasoning: 0, cacheRead: 0, cacheWrite: 0 },
	};
}

// A source that finds `paths` and answers every read with one row naming the path it was asked for.
function fakeSource(name: string, paths: string[]): UsageSource {
	return {
		name,
		discover: async () => paths.map((path) => ({ source: name, path })),
		read: async (handle) => [row(name, handle.path)],
	};
}

describe("combineSources", () => {
	it("discovers every source's handles, in source order", async () => {
		const combined = combineSources([
			fakeSource("one", ["/a", "/b"]),
			fakeSource("two", ["/c"]),
			fakeSource("three", []),
		]);

		expect(await combined.discover()).toEqual([
			{ source: "one", path: "/a" },
			{ source: "one", path: "/b" },
			{ source: "two", path: "/c" },
		]);
	});

	it("reads a handle with the source that discovered it", async () => {
		const combined = combineSources([
			fakeSource("one", []),
			fakeSource("two", []),
		]);

		expect(await combined.read({ source: "two", path: "/x" })).toEqual([
			row("two", "/x"),
		]);
	});

	it("passes the caller's read options on: a V2 skip note reaches `warn`, not stderr", async () => {
		// The real mixed V1/V2 shape: one V1 response in `message`, one V2 usage row in
		// `session_message` that the opencode reader skips with a note.
		const dir = await mkdtemp(join(FIXTURE_ROOT, "combine-"));
		const stderr = vi.spyOn(process.stderr, "write").mockReturnValue(true);
		try {
			const path = join(dir, "opencode.db");
			const db = new DatabaseSync(path);
			try {
				db.exec(MIXED_DDL);
				db.prepare(
					"INSERT INTO session VALUES ('ses_a', 'prj', 'slug', '/work', 'title', '1.0.0', 1, 1)",
				).run();
				db.prepare(
					"INSERT INTO message VALUES ('msg_1', 'ses_a', 1, 1, ?)",
				).run(
					JSON.stringify({
						role: "assistant",
						time: { created: 1_700_000_000_000, completed: 1_700_000_005_000 },
						modelID: "m",
						providerID: "p",
						path: { cwd: "/work" },
						cost: 0,
						tokens: {
							input: 100,
							output: 50,
							reasoning: 10,
							cache: { read: 1000, write: 200 },
						},
						finish: "stop",
					}),
				);
				db.prepare(
					"INSERT INTO session_message VALUES ('sm_1', 'ses_a', 'assistant', 1, 1, ?)",
				).run(
					JSON.stringify({
						agent: "build",
						model: { id: "m", providerID: "p" },
						content: [],
						finish: "stop",
						cost: 0,
						tokens: {
							input: 10,
							output: 5,
							reasoning: 0,
							cache: { read: 0, write: 0 },
						},
						time: { created: 1, completed: 2 },
					}),
				);
			} finally {
				db.close();
			}

			const warnings: string[] = [];
			const combined = combineSources([opencodeSource]);
			const rows = await combined.read(
				{ source: "opencode", path },
				{ warn: (message) => warnings.push(message) },
			);

			expect(rows.map((r) => r.messageId)).toEqual(["msg_1"]);
			expect(warnings).toHaveLength(1);
			expect(warnings[0]).toMatch(/session_message/);
			expect(stderr).not.toHaveBeenCalled();
		} finally {
			stderr.mockRestore();
			await rm(dir, { recursive: true, force: true });
		}
	});

	it("rejects a handle no source owns", async () => {
		const combined = combineSources([fakeSource("one", [])]);
		const stray: SourceHandle = { source: "nope", path: "/x" };

		await expect(combined.read(stray)).rejects.toThrow(
			'no usage source named "nope"',
		);
	});

	it("fails discovery when any source's discovery fails", async () => {
		const broken: UsageSource = {
			name: "broken",
			discover: async () => {
				throw new Error("boom");
			},
			read: async () => [],
		};

		await expect(
			combineSources([fakeSource("one", ["/a"]), broken]).discover(),
		).rejects.toThrow("boom");
	});
});
