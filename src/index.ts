#!/usr/bin/env node
import { readFile, stat } from "node:fs/promises";
import { fileURLToPath } from "node:url";
import { openBrowser, spawnDetached } from "./browser.js";
import { runCli } from "./cli.js";
import { createPricer } from "./pricing.js";
import { LOOPBACK_HOST, startServer } from "./server.js";
import { claudeSource } from "./sources/claude.js";
import { codexSource } from "./sources/codex.js";
import { combineSources } from "./sources/combine.js";
import { opencodeSource } from "./sources/opencode.js";
import { loadStaticFiles } from "./web-assets.js";

const sources = combineSources([opencodeSource, claudeSource, codexSource]);
const pricer = createPricer();

// Composition root, and nothing else: hands the real world - process, the opencode, Claude Code and Codex CLI readers, the
// price table, the frontend build, a node:http server, a browser launcher - to runCli
// (src/cli.ts), which holds every decision and is covered at 100%. This file is excluded from
// the coverage gate as a humble object (vitest.config.ts) and scanned by scripts/branch-guard.ts
// to stay branch-free, so no if/&&/??/ternary belongs here: a new decision goes into cli.ts or a module it calls.
//
// runCli never rejects, and resolves once the server is listening (and the browser has been
// asked to open). The process then stays alive on the server's open handle until SIGINT or
// SIGTERM closes it (see server.ts), and exits with the code set here.
process.exitCode = await runCli(process.argv.slice(2), {
	nodeVersion: process.versions.node,
	// dist/index.js sits one directory below the package root, so ../package.json is the one npm
	// puts in the tarball (always, whatever "files" says) - and the one a checkout has.
	readPackageJson: () =>
		readFile(new URL("../package.json", import.meta.url), "utf8"),
	discover: () => sources.discover(),
	read: (handle, options) => sources.read(handle, options),
	// The size and modification time a live-refresh look compares to skip unchanged files.
	stat: async (handle) => {
		const { size, mtimeMs } = await stat(handle.path);
		return { size, mtimeMs };
	},
	price: (rows, options) => pricer.price(rows, options),
	priceAgain: (rows) => pricer.priceAgain(rows),
	// dist/web/, next to this file once built (see vite.web.config.ts). Run from source (tsx on
	// src/index.ts) this would point at src/web/ - the frontend's unbuilt source, which a browser
	// can't run - so `yarn dev` builds and runs dist/ instead.
	loadAssets: () =>
		loadStaticFiles(fileURLToPath(new URL("web", import.meta.url))),
	serve: (site, port) =>
		startServer(site, { host: LOOPBACK_HOST, port, signals: process }),
	openBrowser: (url) => openBrowser(url, process.platform, spawnDetached),
	now: () => new Date(),
	stdout: (text) => {
		process.stdout.write(text);
	},
	stderr: (text) => {
		process.stderr.write(text);
	},
});
