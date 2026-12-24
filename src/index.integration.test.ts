// Process-level test of the composition root, src/index.ts (a humble object excluded from the
// coverage gate): spawns the real entry point via tsx with --version and checks it prints this
// repo's own package.json version. That proves index.ts's real package.json read path
// (../package.json relative to the entry point) end to end, which the parsePackageVersion unit
// tests and runCli's fakes cannot.
//
// Spawned as `node --import tsx <entry>` rather than via the tsx binary: the tsx CLI spawns a
// child node to run the entry, so a SIGKILL on timeout would kill only the wrapper and orphan
// the child. Running node directly makes the spawned process the only one. The child gets an
// explicit env (a scratch HOME and XDG dirs plus PATH) so a regression that fell through to a
// real scan could never read the user's real data.
import { spawnSync } from "node:child_process";
import { readFile } from "node:fs/promises";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import { makeFixtureDir } from "./__tests__/test-fixture-root.js";
import { NODE_FLOOR, nodeUpgradeMessage } from "./node-version.js";

const ENTRY = fileURLToPath(new URL("./index.ts", import.meta.url));
const REPO_ROOT = fileURLToPath(new URL("..", import.meta.url));
const WITHOUT_ZSTD = fileURLToPath(
	new URL("./__tests__/without-zstd-register.mjs", import.meta.url),
);
const OLD_NODE = fileURLToPath(
	new URL("./__tests__/old-node-version.mjs", import.meta.url),
);
const SPOOFED_NODE_VERSION = "22.14.0"; // keep in step with old-node-version.mjs
const PACKAGE_JSON = new URL("../package.json", import.meta.url);
const FIXTURE_PARENT = fileURLToPath(
	new URL("../node_modules/.cache/my-usage-tests/index/", import.meta.url),
);

const fixtureDir = makeFixtureDir(FIXTURE_PARENT);

// The upgrade message the preflight prints when the child reports Node 22.14.0 (old-node-version.mjs).
const UPGRADE_MESSAGE = nodeUpgradeMessage(SPOOFED_NODE_VERSION, NODE_FLOOR);

// Runs the entry point as on an older Node: node:zlib's zstd removed (see
// without-zstd-register.mjs) and process.versions.node reporting 22.14.0 (see
// old-node-version.mjs, loaded after tsx), under the same scratch HOME and explicit env as the
// plain --version test above.
function runWithoutZstd(args: string[], fakeHome: string) {
	return spawnSync(
		process.execPath,
		[
			"--import",
			WITHOUT_ZSTD,
			"--import",
			"tsx",
			"--import",
			OLD_NODE,
			ENTRY,
			...args,
		],
		{
			cwd: REPO_ROOT,
			encoding: "utf8",
			timeout: 30_000,
			killSignal: "SIGKILL",
			env: {
				PATH: process.env.PATH,
				HOME: fakeHome,
				USERPROFILE: fakeHome,
				XDG_DATA_HOME: `${fakeHome}/.local/share`,
				XDG_CACHE_HOME: `${fakeHome}/.cache`,
			},
		},
	);
}

describe("src/index.ts as a real process", () => {
	it("--version prints exactly this package's version and a newline, nothing on stderr, exit 0", async () => {
		const pkg = JSON.parse(await readFile(PACKAGE_JSON, "utf8")) as {
			version: string;
		};

		const fakeHome = await fixtureDir();

		const result = spawnSync(
			process.execPath,
			["--import", "tsx", ENTRY, "--version"],
			{
				cwd: REPO_ROOT,
				encoding: "utf8",
				timeout: 30_000,
				killSignal: "SIGKILL",
				env: {
					PATH: process.env.PATH,
					HOME: fakeHome,
					USERPROFILE: fakeHome,
					XDG_DATA_HOME: `${fakeHome}/.local/share`,
					XDG_CACHE_HOME: `${fakeHome}/.cache`,
				},
			},
		);

		expect({
			status: result.status,
			stdout: result.stdout,
			stderr: result.stderr,
		}).toEqual({ status: 0, stdout: `${pkg.version}\n`, stderr: "" });
	}, 40_000);

	// node:zlib gained zstd in Node 22.15. Anything under index.ts that touches zstd at load time
	// - a static `import { zstdDecompressSync } from "node:zlib"` (a SyntaxError at link), or a
	// CommonJS dependency destructuring `createZstdDecompress` and calling `.bind` on it (undici's
	// decompress interceptor, a TypeError) - fails before the Node-version preflight can print its
	// upgrade message, even for --version and --help. The preload removes zstd from node:zlib
	// for both `import` and `require()` to approximate such a Node.
	it("--version still runs when node:zlib has no zstd (an older Node)", async () => {
		const pkg = JSON.parse(await readFile(PACKAGE_JSON, "utf8")) as {
			version: string;
		};

		const result = runWithoutZstd(["--version"], await fixtureDir());

		expect({
			status: result.status,
			stdout: result.stdout,
			stderr: result.stderr,
		}).toEqual({ status: 0, stdout: `${pkg.version}\n`, stderr: "" });
	}, 40_000);

	it("--help still runs when node:zlib has no zstd (an older Node)", async () => {
		const result = runWithoutZstd(["--help"], await fixtureDir());

		expect(result.stderr).not.toContain("SyntaxError");
		expect(result.stderr).not.toContain("TypeError");
		expect(result.status).toBe(0);
		expect(result.stdout.startsWith("Usage: my-usage")).toBe(true);
	}, 40_000);

	// No arguments is the path that goes on to start the dashboard. The child reports Node 22.14.0
	// (old-node-version.mjs), so on any Node the preflight stops it with the upgrade message and a
	// non-zero exit, and reaching that message proves nothing crashed while loading.
	it("no arguments reaches the Node-version message instead of crashing at load when node:zlib has no zstd", async () => {
		const result = runWithoutZstd([], await fixtureDir());

		expect(result.stderr).not.toContain("SyntaxError");
		expect(result.stderr).not.toContain("TypeError");
		expect(result.status).not.toBe(0);
		expect(result.stderr).toContain(UPGRADE_MESSAGE);
	}, 40_000);
});
