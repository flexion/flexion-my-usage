// Process-level test of the composition root, src/index.ts (a humble object excluded from the
// coverage gate): spawns the real entry point via tsx with --version and checks it prints this
// repo's own package.json version. That proves index.ts's real package.json read path
// (../package.json relative to the entry point) end to end, which the parsePackageVersion unit
// tests and runCli's fakes cannot.
//
// Spawned via tsx, the same way src/check-branch-guard.integration.test.ts runs its script.
import { spawnSync } from "node:child_process";
import { readFile } from "node:fs/promises";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";

const ENTRY = fileURLToPath(new URL("./index.ts", import.meta.url));
const TSX = fileURLToPath(new URL("../node_modules/.bin/tsx", import.meta.url));
const PACKAGE_JSON = new URL("../package.json", import.meta.url);

describe("src/index.ts as a real process", () => {
	it("--version prints exactly this package's version and a newline, nothing on stderr, exit 0", async () => {
		const pkg = JSON.parse(await readFile(PACKAGE_JSON, "utf8")) as {
			version: string;
		};

		const result = spawnSync(TSX, [ENTRY, "--version"], {
			encoding: "utf8",
			timeout: 30_000,
			killSignal: "SIGKILL",
		});

		expect(result.stdout).toBe(`${pkg.version}\n`);
		expect(result.stderr).toBe("");
		expect(result.status).toBe(0);
	}, 40_000);
});
