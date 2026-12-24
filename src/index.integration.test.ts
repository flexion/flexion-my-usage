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

const ENTRY = fileURLToPath(new URL("./index.ts", import.meta.url));
const REPO_ROOT = fileURLToPath(new URL("..", import.meta.url));
const WITHOUT_ZSTD = fileURLToPath(
	new URL("./__tests__/without-zstd-register.mjs", import.meta.url),
);
const PACKAGE_JSON = new URL("../package.json", import.meta.url);
const FIXTURE_PARENT = fileURLToPath(
	new URL("../node_modules/.cache/my-usage-tests/index/", import.meta.url),
);

const fixtureDir = makeFixtureDir(FIXTURE_PARENT);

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

	// node:zlib gained zstd in Node 22.15. A static `import { zstdDecompressSync } from
	// "node:zlib"` anywhere under index.ts fails to link on an older Node, with a SyntaxError that
	// lands before the Node-version preflight can print its upgrade message (even for --version
	// and --help). The preload strips zstd from node:zlib to stand in for that Node.
	it.each([["--version"], ["--help"]])(
		"%s still runs when node:zlib has no zstd (an older Node)",
		async (flag) => {
			const fakeHome = await fixtureDir();

			const result = spawnSync(
				process.execPath,
				["--import", WITHOUT_ZSTD, "--import", "tsx", ENTRY, flag],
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

			expect(result.stderr).not.toContain("SyntaxError");
			expect(result.status).toBe(0);
			expect(result.stdout).not.toBe("");
		},
		40_000,
	);
});
