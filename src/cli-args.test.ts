// Specifies parseCliArgs with plain argv arrays: every flag, every combination that matters, and
// every malformed input the CLI turns into a usage error. No process.argv, no stdout.
import { readFile } from "node:fs/promises";
import { describe, expect, it } from "vitest";
import { parseCliArgs, parsePlan, parsePort, USAGE } from "./cli-args.js";
import { DAY_PATH } from "./usage-day.js";
import { DATA_PATH } from "./usage-payload.js";
import { VERSION_PATH } from "./usage-version.js";

const DEFAULTS = {
	help: false,
	version: false,
	refreshPrices: false,
	noPriceRefresh: false,
	open: true,
	port: 0,
	plan: null,
};

describe("parseCliArgs: defaults", () => {
	it("no arguments -> help off, no refresh, open the browser, OS-chosen port", () => {
		expect(parseCliArgs([])).toEqual({ ok: true, options: DEFAULTS });
	});
});

describe("parseCliArgs: each flag", () => {
	it("--help", () => {
		expect(parseCliArgs(["--help"])).toEqual({
			ok: true,
			options: { ...DEFAULTS, help: true },
		});
	});

	it("-h is --help", () => {
		expect(parseCliArgs(["-h"])).toEqual({
			ok: true,
			options: { ...DEFAULTS, help: true },
		});
	});

	it("--version", () => {
		expect(parseCliArgs(["--version"])).toEqual({
			ok: true,
			options: { ...DEFAULTS, version: true },
		});
	});

	it("-v is --version", () => {
		expect(parseCliArgs(["-v"])).toEqual({
			ok: true,
			options: { ...DEFAULTS, version: true },
		});
	});

	it("--help and --version together set both; runCli decides that help wins", () => {
		expect(parseCliArgs(["--help", "--version"])).toEqual({
			ok: true,
			options: { ...DEFAULTS, help: true, version: true },
		});
	});

	it("--refresh-prices", () => {
		expect(parseCliArgs(["--refresh-prices"])).toEqual({
			ok: true,
			options: { ...DEFAULTS, refreshPrices: true },
		});
	});

	it("--no-price-refresh", () => {
		expect(parseCliArgs(["--no-price-refresh"])).toEqual({
			ok: true,
			options: { ...DEFAULTS, noPriceRefresh: true },
		});
	});

	it("--no-open turns the browser off", () => {
		expect(parseCliArgs(["--no-open"])).toEqual({
			ok: true,
			options: { ...DEFAULTS, open: false },
		});
	});

	it("--port <n> as two tokens", () => {
		expect(parseCliArgs(["--port", "8123"])).toEqual({
			ok: true,
			options: { ...DEFAULTS, port: 8123 },
		});
	});

	it("--port=<n> as one token", () => {
		expect(parseCliArgs(["--port=8123"])).toEqual({
			ok: true,
			options: { ...DEFAULTS, port: 8123 },
		});
	});

	it("--port 0 is an explicit request for an OS-chosen port", () => {
		expect(parseCliArgs(["--port", "0"])).toEqual({
			ok: true,
			options: DEFAULTS,
		});
	});

	it("the last --port wins when it is repeated", () => {
		expect(parseCliArgs(["--port", "1", "--port", "2"])).toEqual({
			ok: true,
			options: { ...DEFAULTS, port: 2 },
		});
	});

	// Also covers --refresh-prices and --no-price-refresh combining without either canceling
	// the other (they answer different questions): both come out true below, alongside the
	// other two flags. Hand-verified by reintroducing a cancellation bug (either price flag
	// flipping the other) and confirming this test alone still caught it - but only for that
	// cancellation shape. This test also passes --no-open and --port, so it can't see the two
	// price flags disturbing an unrelated default; the next test covers that gap.
	it("flags combine, in any order", () => {
		expect(
			parseCliArgs([
				"--no-open",
				"--port",
				"9000",
				"--refresh-prices",
				"--no-price-refresh",
			]),
		).toEqual({
			ok: true,
			options: {
				help: false,
				version: false,
				refreshPrices: true,
				noPriceRefresh: true,
				open: false,
				port: 9000,
				plan: null,
			},
		});
	});

	// Narrower than the test above: both price flags set together, with open and port left at
	// their defaults, so a mutation coupling the price flags to an unrelated field isn't masked
	// by --no-open/--port also being on the command line.
	it("--refresh-prices and --no-price-refresh combine without disturbing the other defaults", () => {
		expect(parseCliArgs(["--refresh-prices", "--no-price-refresh"])).toEqual({
			ok: true,
			options: { ...DEFAULTS, refreshPrices: true, noPriceRefresh: true },
		});
	});
});

describe("parseCliArgs: --plan", () => {
	it("--plan <usd> is the monthly subscription price", () => {
		expect(parseCliArgs(["--plan", "20"])).toEqual({
			ok: true,
			options: { ...DEFAULTS, plan: 20 },
		});
	});

	it("--plan=<usd> as one token, with cents", () => {
		expect(parseCliArgs(["--plan=17.5"])).toEqual({
			ok: true,
			options: { ...DEFAULTS, plan: 17.5 },
		});
	});

	it("repeating --plan adds the subscriptions up: one price for everything the person pays", () => {
		expect(parseCliArgs(["--plan", "20", "--plan", "100"])).toEqual({
			ok: true,
			options: { ...DEFAULTS, plan: 120 },
		});
	});

	it.each(["abc", "0"])(
		'--plan "%s" is a usage error naming the value',
		(raw) => {
			const result = parseCliArgs([`--plan=${raw}`]);
			expect(result.ok).toBe(false);
			if (result.ok) return;
			expect(result.message).toContain(
				`--plan must be a price in dollars like 20 or 17.50, at least 0.01, up to 7 digits, not "${raw}"`,
			);
			expect(result.message).toContain("Run my-usage --help for usage.");
		},
	);

	it("one bad --plan among good ones is still an error naming the bad value", () => {
		const result = parseCliArgs(["--plan", "20", "--plan", "free"]);
		expect(result.ok).toBe(false);
		if (result.ok) return;
		expect(result.message).toContain('not "free"');
	});
});

describe("parsePlan", () => {
	it.each([
		["20", 20],
		["17.50", 17.5],
		["0.99", 0.99],
		["007", 7],
		["0.01", 0.01],
		["9999999.99", 9999999.99],
		["9999999", 9999999],
	])("%s -> %d", (raw, expected) => {
		expect(parsePlan(raw)).toBe(expected);
	});

	it.each([
		"0",
		"0.0",
		"-1",
		"1e3",
		".5",
		"5.",
		" 5",
		"20 ",
		"$20",
		"Infinity",
		"x",
		"",
		"+5",
		"0.00",
		"0.001",
		`0.${"0".repeat(323)}5`,
		`1${"0".repeat(308)}`,
		"12345678",
		"1.234",
	])("%s -> undefined", (raw) => {
		expect(parsePlan(raw)).toBeUndefined();
	});
});

describe("parseCliArgs: usage errors", () => {
	function expectUsageError(argv: string[], ...fragments: string[]): void {
		const result = parseCliArgs(argv);
		expect(result.ok).toBe(false);
		if (result.ok) return;
		expect(result.message).toMatch(/^my-usage: /);
		expect(result.message).toContain("Run my-usage --help for usage.");
		for (const fragment of fragments) {
			expect(result.message).toContain(fragment);
		}
	}

	it("an unknown flag names the flag", () => {
		expectUsageError(["--bogus"], "--bogus");
	});

	it("a positional argument is rejected", () => {
		expectUsageError(["extra"], "extra");
	});

	it("--port with no value", () => {
		expectUsageError(["--port"], "--port");
	});

	it("a boolean flag given a value", () => {
		expectUsageError(["--help=true"], "--help");
		expectUsageError(["--version=1"], "--version");
	});

	it.each([
		["abc", "not a number"],
		["65536", "above the TCP range"],
		["80.5", "not an integer"],
		["", "empty"],
		["0x50", "hex"],
	])("--port %s (%s) -> a range message naming the value", (raw) => {
		expectUsageError(
			["--port", raw],
			`--port must be a whole number from 0 to 65535, not "${raw}"`,
		);
	});

	it("--port=-1 (negative, joined so the tokenizer sees it as a value) -> the range message", () => {
		expectUsageError(
			["--port=-1"],
			'--port must be a whole number from 0 to 65535, not "-1"',
		);
	});

	it("--port -1 (two tokens) is ambiguous to the tokenizer, and still a usage error", () => {
		expectUsageError(["--port", "-1"], "--port");
	});
});

describe("parsePort", () => {
	it.each([
		["0", 0],
		["1", 1],
		["8080", 8080],
		["65535", 65535],
		["007", 7],
	])("%s -> %d", (raw, expected) => {
		expect(parsePort(raw)).toBe(expected);
	});

	it.each([
		"65536",
		"99999999999",
		"-1",
		"1.5",
		"1e3",
		" 80",
		"80 ",
		"",
		"port",
	])("%s -> undefined", (raw) => {
		expect(parsePort(raw)).toBeUndefined();
	});
});

describe("USAGE", () => {
	it("documents every flag the parser accepts, and the stop instruction", () => {
		for (const flag of [
			"--port <n>",
			"--plan <usd>",
			"--no-open",
			"--refresh-prices",
			"--no-price-refresh",
			"-h, --help",
			"-v, --version",
		]) {
			expect(USAGE).toContain(flag);
		}
		expect(USAGE).toContain("127.0.0.1");
		// The three sources, pinned to literal text (myusage-gow.44): it once named only opencode.
		expect(USAGE).toContain(
			"Scans your local opencode, Claude Code and Codex CLI usage, works out a notional\ncost, and serves a dashboard from a local server (bound to 127.0.0.1 only), opened in\nyour default browser. Press Ctrl+C to stop.\n",
		);
		expect(USAGE).toContain("Ctrl+C");
		expect(USAGE.endsWith("\n")).toBe(true);
	});

	it("ends with an Environment block naming every variable that moves a read or the price fetch", () => {
		const names = [
			"OPENCODE_DB",
			"XDG_DATA_HOME",
			"CLAUDE_CONFIG_DIR",
			"CODEX_HOME",
			"XDG_CACHE_HOME",
			"HTTPS_PROXY",
			"HTTP_PROXY",
			"NO_PROXY",
		];
		const block = USAGE.slice(USAGE.indexOf("\nEnvironment:\n"));
		expect(block.startsWith("\nEnvironment:\n")).toBe(true);
		expect(USAGE.indexOf("Environment:")).toBeGreaterThan(
			USAGE.indexOf("Options:"),
		);
		for (const name of names) {
			expect(block, name).toMatch(new RegExp(`^  ${name} {2,}\\S`, "m"));
		}
	});

	it("keeps every line of the Environment block within 100 characters", () => {
		expect(USAGE).toContain("Environment:");
		const block = USAGE.slice(USAGE.indexOf("Environment:"));
		for (const line of block.split("\n")) {
			expect(line.length, line).toBeLessThanOrEqual(100);
		}
		expect(USAGE.endsWith("\n")).toBe(true);
		expect(USAGE.endsWith("\n\n")).toBe(false);
	});

	it("appears verbatim in README.md's Usage section, so the docs can't drift from --help", async () => {
		const readme = await readFile(
			new URL("../README.md", import.meta.url),
			"utf8",
		);
		expect(readme).toContain(`\`\`\`\n${USAGE}\`\`\``);
	});

	it("names every route the server serves in README.md, the day route among them", async () => {
		const readme = await readFile(
			new URL("../README.md", import.meta.url),
			"utf8",
		);
		for (const path of [DATA_PATH, DAY_PATH, VERSION_PATH]) {
			expect(readme, path).toContain(`\`${path}`);
		}
	});
});
