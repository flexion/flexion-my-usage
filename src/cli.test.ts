// Specifies runCli end to end with plain fakes behind CliDeps: what gets called, in what order,
// with what, and what lands on stdout/stderr and in the exit code. The pure stages in the middle
// (aggregateDaily, usagePayloadJson) run for real - they're deterministic and already specified
// by their own tests - so the data handed to `serve` is the real payload the page fetches. No
// process.argv, no process.exit, no real server, no real browser, no real opencode database, no
// real frontend build.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
	type CliDeps,
	EXIT_FAILURE,
	EXIT_OK,
	EXIT_USAGE,
	errorMessage,
	READ_CONCURRENCY,
	runCli,
} from "./cli.js";
import { USAGE } from "./cli-args.js";
import { NODE_FLOOR } from "./node-version.js";
import type { PricedRow } from "./pricing.js";
import {
	DATA_PATH,
	type RunningServer,
	reply,
	type Site,
	type StaticFile,
} from "./server.js";
import type { NormalizedUsageRow, SourceHandle } from "./sources/types.js";
import { DAY_PATH, type DayResponses } from "./usage-day.js";
import type { RateCard, UsagePayload } from "./usage-payload.js";
import { type UsageVersion, versionChanged } from "./usage-version.js";
import type { DateRange, UsageWindow } from "./usage-window.js";
import { cacheLatency } from "./web/lib/latency.fixtures.js";

type TokenBuckets = NormalizedUsageRow["tokens"];

const HANDLE_A: SourceHandle = {
	source: "opencode",
	path: "/data/opencode.db",
};
const HANDLE_B: SourceHandle = {
	source: "opencode",
	path: "/data/opencode-beta.db",
};
const HANDLE_C: SourceHandle = {
	source: "opencode",
	path: "/data/opencode-channel.db",
};

function row(messageId: string, input: number): NormalizedUsageRow {
	return {
		source: "opencode",
		provider: "anthropic",
		model: "claude-sonnet-4-5",
		timestamp: new Date(),
		sessionId: "ses_test",
		messageId,
		tokens: { input, output: 0, reasoning: 0, cacheRead: 0, cacheWrite: 0 },
	};
}

/** A rate card for the row's model: `input` USD per million, the other rates a multiple of it. */
function cardOf(x: NormalizedUsageRow, input = 3): RateCard {
	return {
		provider: x.provider,
		model: x.model,
		rates: {
			input,
			output: input * 5,
			cacheRead: null,
			cacheWrite: null,
			reasoning: null,
		},
		tableKey: x.model,
		listPrice: false,
		overridden: false,
	};
}

interface Recorded {
	deps: CliDeps;
	calls: string[];
	stdout: string;
	stderr: string;
	served: { site: Site; port: number } | undefined;
	priceOptions: { refresh: boolean; noPriceRefresh: boolean } | undefined;
	opened: string | undefined;
}

const SERVER_URL = "http://127.0.0.1:43210/";

// Stands in for the frontend build; runCli only passes it through to serve(), untouched.
const FILES: ReadonlyMap<string, StaticFile> = new Map([
	[
		"/index.html",
		{ contentType: "text/html; charset=utf-8", body: Buffer.from("<html>") },
	],
]);

/** The data route's body as served, parsed back into the wire shape. */
function servedPayload(
	r: Recorded,
	window: UsageWindow | DateRange = "30d",
	source: string | null = null,
): UsagePayload {
	return JSON.parse(
		r.served?.site.data(window, source) ?? "null",
	) as UsagePayload;
}

/** Every model id with any usage anywhere in the served payload's window. */
function servedModels(r: Recorded): string[] {
	return servedPayload(r).days.flatMap((day) =>
		Object.values(day.byModel).map((totals) => totals.model),
	);
}

function fakeServer(): RunningServer {
	return {
		url: SERVER_URL,
		port: 43210,
		close: () => Promise.resolve(),
		closed: new Promise(() => {}),
	};
}

/** A CliDeps whose every member records itself; each can be replaced per test. */
function record(overrides: Partial<CliDeps> = {}): Recorded {
	let stamps = 0;
	const r: Recorded = {
		calls: [],
		stdout: "",
		stderr: "",
		served: undefined,
		priceOptions: undefined,
		opened: undefined,
		deps: {
			nodeVersion: NODE_FLOOR.join("."),
			readPackageJson: async () => {
				r.calls.push("readPackageJson");
				return '{"name":"@flexion.us/my-usage","version":"1.2.3"}';
			},
			loadAssets: async () => {
				r.calls.push("loadAssets");
				return FILES;
			},
			discover: async () => {
				r.calls.push("discover");
				return [HANDLE_A, HANDLE_B];
			},
			read: async (handle) => {
				r.calls.push(`read ${handle.path}`);
				return handle === HANDLE_A
					? [row("a1", 10), row("a2", 20)]
					: [row("b1", 30)];
			},
			price: async (rows, options) => {
				r.calls.push(`price ${rows.length}`);
				r.priceOptions = options;
				return rows.map(
					(x): PricedRow => ({
						...x,
						notionalCost: 0.5,
						unpriced: false,
						rateCard: cardOf(x),
					}),
				);
			},
			priceAgain: async (rows) => {
				r.calls.push(`priceAgain ${rows.length}`);
				return rows.map(
					(x): PricedRow => ({
						...x,
						notionalCost: 0.5,
						unpriced: false,
						rateCard: cardOf(x),
					}),
				);
			},
			serve: async (site, port) => {
				r.calls.push(`serve ${port}`);
				r.served = { site, port };
				return fakeServer();
			},
			openBrowser: async (url) => {
				r.calls.push(`open ${url}`);
				r.opened = url;
			},
			// Every stat differs from the last, so every file is read at every look. The tests of
			// the skipping of unchanged files (myusage-gow.62) drive their own stamps.
			stat: async () => ({ size: 1, mtimeMs: ++stamps }),
			now: () => new Date(),
			stdout: (text) => {
				r.stdout += text;
			},
			stderr: (text) => {
				r.stderr += text;
			},
			...overrides,
		},
	};
	return r;
}

describe("exit code constants", () => {
	it("EXIT_OK, EXIT_FAILURE, EXIT_USAGE are 0, 1, 2 - not just self-comparisons (myusage-4xu.109)", () => {
		// Every runCli() assertion below compares against these same imported constants (e.g.
		// expect(code).toBe(EXIT_OK)), so a silent change to a constant's value (EXIT_OK slipping
		// to 7, say) would stay invisible to the whole suite - it would just be comparing the
		// mutated constant against itself. Pin them to their real literal values directly, the way
		// PR #100 already pinned NO_DATA_HINT/PRE_1_3_16_NOTE to literal text (myusage-4xu.76).
		// All three are otherwise unpinned - cli-args.test.ts anchors the USAGE help text against
		// README, which is a different constant from EXIT_USAGE (the exit code); this test is
		// EXIT_USAGE's only guard.
		expect(EXIT_OK).toBe(0);
		expect(EXIT_FAILURE).toBe(1);
		expect(EXIT_USAGE).toBe(2);
	});
});

describe("runCli: usage by source", () => {
	const NOW = new Date(2026, 2, 15, 13);
	/** A response of `source` at noon `daysAgo` days before NOW, 10 tokens (the fake prices it 0.5). */
	const at = (
		name: string,
		source: string,
		daysAgo = 0,
		extra: Partial<NormalizedUsageRow> = {},
	): NormalizedUsageRow => ({
		...row(name, 10),
		source,
		timestamp: new Date(2026, 2, 15 - daysAgo, 12),
		...extra,
	});
	const reading = (rows: NormalizedUsageRow[]): Recorded =>
		record({
			now: () => NOW,
			discover: async () => [HANDLE_A],
			read: async () => rows,
		});
	// Today: opencode one, Claude Code two (one inside the pdf skill), Codex one (inside review).
	// Claude Code once more 20 days ago (in 30d, not 7d), and one each of Claude Code and Codex 40
	// days ago (in the 30d window's previous window only).
	function sourced(): Recorded {
		return reading([
			at("o1", "opencode"),
			at("c1", "claude", 0, {
				project: "/work/app",
				skillsReported: true,
				skill: "pdf",
			}),
			at("c2", "claude", 0, { project: "/work/app", skillsReported: true }),
			at("x1", "codex", 0, {
				project: "/work/cx",
				skillsReported: true,
				skill: "review",
			}),
			at("c3", "claude", 20, {
				project: "/work/old",
				skillsReported: true,
				skill: "docx",
			}),
			at("c4", "claude", 40),
			at("x2", "codex", 40),
		]);
	}
	const responses = (payload: UsagePayload) =>
		payload.days.reduce((n, d) => n + d.responses, 0);

	it("lists the sources present, in the page's order, in every window's payload, even one a window has none of", async () => {
		// Codex's only response is 20 days old: the 7d and mtd windows have none of it.
		const r = reading([
			at("o1", "opencode"),
			at("c1", "claude"),
			at("x1", "codex", 20),
		]);
		expect(await runCli([], r.deps)).toBe(EXIT_OK);
		for (const window of ["today", "7d", "30d", "90d", "mtd"] as const) {
			expect(servedPayload(r, window).sources, window).toEqual([
				"opencode",
				"claude",
				"codex",
			]);
		}
		const codexResponses = (window: UsageWindow) =>
			servedPayload(r, window).days.reduce(
				(n, d) => n + (d.bySource.codex?.responses ?? 0),
				0,
			);
		expect(codexResponses("today")).toBe(0);
		expect(codexResponses("7d")).toBe(0);
		expect(codexResponses("mtd")).toBe(0);
		expect(codexResponses("30d")).toBe(1);
	});

	it("splits each day by source, and the sources add up to the day", async () => {
		const r = sourced();
		await runCli([], r.deps);
		const today = servedPayload(r).days.at(-1);
		expect(today?.bySource).toEqual({
			opencode: { notionalCost: 0.5, tokens: 10, responses: 1 },
			claude: { notionalCost: 1, tokens: 20, responses: 2 },
			codex: { notionalCost: 0.5, tokens: 10, responses: 1 },
		});
		const parts = Object.values(today?.bySource ?? {});
		const sum = (pick: (t: (typeof parts)[number]) => number) =>
			parts.reduce((n, t) => n + pick(t), 0);
		expect(sum((t) => t.responses)).toBe(today?.responses);
		expect(sum((t) => t.tokens)).toBe(today?.tokens);
		expect(sum((t) => t.notionalCost)).toBeCloseTo(today?.notionalCost ?? NaN);
	});

	it("serves only one source's usage when asked for it: days, previous window, efficiency, projects, skills, sessions, breakdown", async () => {
		const r = sourced();
		await runCli([], r.deps);
		const all = servedPayload(r);
		const claude = servedPayload(r, "30d", "claude");
		const codex = servedPayload(r, "30d", "codex");
		expect(responses(all)).toBe(5);
		expect(responses(claude)).toBe(3);
		expect(responses(codex)).toBe(1);
		expect(claude.efficiency.responses).toBe(3);
		expect(claude.breakdown.map((b) => [b.source, b.responses])).toEqual([
			["claude", 1],
			["claude", 2],
		]);
		expect(claude.sessions.map((s) => s.source)).toEqual(["claude"]);
		expect(claude.latency.sources.map((s) => s.source)).toEqual(["claude"]);
		expect(Object.keys(claude.days.at(-1)?.bySource ?? {})).toEqual(["claude"]);
		const projects = (p: UsagePayload) =>
			p.projects.map((entry) => entry.project).sort();
		expect(projects(all)).toEqual([
			"/work/app",
			"/work/cx",
			"/work/old",
			"unknown",
		]);
		expect(projects(claude)).toEqual(["/work/app", "/work/old"]);
		expect(projects(codex)).toEqual(["/work/cx"]);
		const skills = (p: UsagePayload) =>
			p.skills.bySkill.map((entry) => entry.skill).sort();
		expect(skills(all)).toEqual(["docx", "pdf", "review"]);
		expect(skills(claude)).toEqual(["docx", "pdf"]);
		expect(claude.skills.reportingResponses).toBe(3);
		expect(skills(codex)).toEqual(["review"]);
		// Every window follows it.
		expect(responses(servedPayload(r, "7d", "claude"))).toBe(2);
		// The previous window's totals follow it too: the 40-day-old responses.
		expect(all.previous).toEqual({ notionalCost: 1, tokens: 20, responses: 2 });
		expect(claude.previous).toEqual({
			notionalCost: 0.5,
			tokens: 10,
			responses: 1,
		});
		expect(codex.previous).toEqual({
			notionalCost: 0.5,
			tokens: 10,
			responses: 1,
		});
		expect(servedPayload(r, "30d", "opencode").previous.responses).toBe(0);
	});

	it("keeps listing every source when one is chosen, so the page can still offer the others", async () => {
		const r = sourced();
		await runCli([], r.deps);
		expect(servedPayload(r, "30d", "codex").sources).toEqual([
			"opencode",
			"claude",
			"codex",
		]);
	});

	it("a source that isn't present is all of them, not an empty page", async () => {
		const r = sourced();
		await runCli([], r.deps);
		const all = servedPayload(r);
		expect(servedPayload(r, "30d", "nonesuch")).toEqual(all);
		expect(servedPayload(r, "30d", "constructor")).toEqual(all);
	});

	it("with nothing read, there are no sources to list", async () => {
		const r = record({
			discover: async () => [HANDLE_A],
			read: async () => [],
		});
		await runCli([], r.deps);
		expect(servedPayload(r).sources).toEqual([]);
	});
});

describe("runCli: --plan", () => {
	it("hands the monthly price to the page in every window's payload", async () => {
		const r = record();
		expect(await runCli(["--plan", "20"], r.deps)).toBe(EXIT_OK);
		for (const window of ["today", "7d", "30d", "90d", "mtd"] as const) {
			expect(servedPayload(r, window).planMonthlyPrice, window).toBe(20);
		}
	});

	it("serves no price when none was given, so the page shows no plan tile", async () => {
		const r = record();
		await runCli([], r.deps);
		expect(servedPayload(r).planMonthlyPrice).toBeNull();
	});
});

describe("runCli: the happy path", () => {
	it("loads the page, scans, prices, serves page + data on an OS-chosen port, opens the browser, exits 0", async () => {
		const r = record();
		const code = await runCli([], r.deps);

		expect(code).toBe(EXIT_OK);
		expect(r.calls).toEqual([
			"loadAssets",
			"discover",
			`read ${HANDLE_A.path}`,
			`read ${HANDLE_B.path}`,
			"price 3",
			"serve 0",
			`open ${SERVER_URL}`,
		]);
		expect(r.priceOptions).toEqual({ refresh: false, noPriceRefresh: false });
		expect(r.served?.port).toBe(0);
		expect(r.served?.site.files).toBe(FILES);
		const payload = servedPayload(r);
		expect(payload.days).toHaveLength(30);
		expect(payload.days.at(-1)).toMatchObject({
			responses: 3,
			tokens: 60,
			notionalCost: 1.5,
		});
		// Nothing skipped when every discovered database read fine (myusage-4xu.98).
		expect(payload.skipped).toEqual({ skipped: 0, total: 2 });
		expect(r.opened).toBe(SERVER_URL);
		// Hardcoded, not built from the imported PRE_1_3_16_NOTE constant (myusage-4xu.76): a
		// self-comparison against the same constant would still pass if its wording were gutted.
		expect(r.stdout).toBe(
			"my-usage: 3 responses in the last 30 days (3 scanned in total)\n" +
				"Note: usage from before opencode v1.3.16 may be over-billed on reasoning-heavy models " +
				"(OpenAI, Gemini) - an old bug double-counted reasoning tokens, and there's no way to spot " +
				"or correct affected rows after the fact.\n" +
				`Serving at ${SERVER_URL} - press Ctrl+C to stop.\n`,
		);
		expect(r.stderr).toBe("");
	});

	it("counts only the window's responses in the summary, with the scanned total beside it", async () => {
		const old = row("old", 5);
		old.timestamp = new Date(Date.now() - 60 * 24 * 60 * 60 * 1000);
		const r = record({
			discover: async () => [HANDLE_A],
			read: async () => [row("a1", 10), old],
		});
		expect(await runCli([], r.deps)).toBe(EXIT_OK);
		expect(r.stdout).toContain(
			"my-usage: 1 response in the last 30 days (2 scanned in total)",
		);
	});

	it("words the window's count by itself and groups both counts by thousands", async () => {
		const stale = (id: string) => {
			const old = row(id, 5);
			old.timestamp = new Date(Date.now() - 60 * 24 * 60 * 60 * 1000);
			return old;
		};
		const summary = async (inWindow: number, outside: number) => {
			const r = record({
				discover: async () => [HANDLE_A],
				read: async () => [
					...Array.from({ length: inWindow }, (_, i) => row(`in${i}`, 1)),
					...Array.from({ length: outside }, (_, i) => stale(`out${i}`)),
				],
			});
			expect(await runCli([], r.deps)).toBe(EXIT_OK);
			return r.stdout.split("\n")[0];
		};
		expect(await summary(1, 1499)).toBe(
			"my-usage: 1 response in the last 30 days (1,500 scanned in total)",
		);
		expect(await summary(1000, 1500)).toBe(
			"my-usage: 1,000 responses in the last 30 days (2,500 scanned in total)",
		);
		expect(await summary(0, 0)).toBe(
			"my-usage: 0 responses in the last 30 days (0 scanned in total)",
		);
	});

	it("serves the same scan under each window the data route can ask for", async () => {
		const tenDaysAgo = row("ten", 7);
		tenDaysAgo.timestamp = new Date(Date.now() - 10 * 24 * 60 * 60 * 1000);
		const sixtyDaysAgo = row("sixty", 9);
		sixtyDaysAgo.timestamp = new Date(Date.now() - 60 * 24 * 60 * 60 * 1000);
		let reads = 0;
		const r = record({
			// One of the two databases can't be read: the page's skipped note must reach every window.
			discover: async () => [HANDLE_A, HANDLE_B],
			read: async (handle) => {
				if (handle === HANDLE_B) throw new Error("bad");
				reads += 1;
				return [row("now", 10), tenDaysAgo, sixtyDaysAgo];
			},
		});
		expect(await runCli([], r.deps)).toBe(EXIT_OK);

		const total = (window: UsageWindow) =>
			servedPayload(r, window).days.reduce((n, day) => n + day.tokens, 0);
		expect(servedPayload(r, "7d").days).toHaveLength(7);
		expect(total("7d")).toBe(10);
		expect(servedPayload(r, "30d").days).toHaveLength(30);
		expect(total("30d")).toBe(17);
		expect(servedPayload(r, "90d").days).toHaveLength(90);
		expect(total("90d")).toBe(26);
		for (const window of ["today", "7d", "30d", "90d", "mtd"] as const) {
			expect(servedPayload(r, window).skipped, window).toEqual({
				skipped: 1,
				total: 2,
			});
		}
		// One scan and one pricing pass, however many windows are asked for.
		expect(r.calls.filter((c) => c.startsWith("price"))).toHaveLength(1);
		expect(reads).toBe(1);
	});

	it("month to date runs from the 1st of the local month through today", async () => {
		// Local wall-clock times (never epoch ms), so the days are the same in any zone.
		const lastOfPrevious = row("feb-28", 7);
		lastOfPrevious.timestamp = new Date(2026, 1, 28, 12);
		const firstOfMonth = row("mar-01", 3);
		firstOfMonth.timestamp = new Date(2026, 2, 1, 12);
		const today = row("mar-15", 10);
		today.timestamp = new Date(2026, 2, 15, 12);
		const r = record({
			now: () => new Date(2026, 2, 15, 13),
			discover: async () => [HANDLE_A],
			read: async () => [lastOfPrevious, firstOfMonth, today],
		});
		expect(await runCli([], r.deps)).toBe(EXIT_OK);
		const total = (window: UsageWindow) =>
			servedPayload(r, window).days.reduce((n, day) => n + day.tokens, 0);
		const { days } = servedPayload(r, "mtd");
		expect(days).toHaveLength(15);
		expect(days[0]?.day).toBe("2026-03-01");
		expect(days.at(-1)?.day).toBe("2026-03-15");
		// 1 March through today: the last day of February is left out...
		expect(total("mtd")).toBe(13);
		// ...though the 30-day window, reaching back to 14 February, still has it.
		expect(total("30d")).toBe(20);
		expect(total("7d")).toBe(10);
	});

	it("last month is every day of the previous calendar month, oldest first, and leaves out today", async () => {
		// Local wall-clock times (never epoch ms), so the days are the same in any zone. Today is
		// 31 March: stepping the month back from the 31st would land in March again.
		const at = (month: number, day: number, input: number) => {
			const r = row(`m${month}-d${day}`, input);
			r.timestamp = new Date(2026, month - 1, day, 12);
			return r;
		};
		const rows = [
			at(3, 31, 1), // today: not in last month
			at(3, 1, 2), // this month, not last month
			at(2, 28, 4), // last day of February
			at(2, 1, 8), // first day of February
			at(1, 31, 16), // January
		];
		const r = record({
			now: () => new Date(2026, 2, 31, 13),
			discover: async () => [HANDLE_A],
			read: async () => rows,
		});
		expect(await runCli([], r.deps)).toBe(EXIT_OK);
		const { days } = servedPayload(r, "last-month");
		expect(days).toHaveLength(28);
		expect(days[0]?.day).toBe("2026-02-01");
		expect(days.at(-1)?.day).toBe("2026-02-28");
		expect(days.map((d) => d.day)).toEqual([...days.map((d) => d.day)].sort());
		expect(days.reduce((n, d) => n + d.tokens, 0)).toBe(12);
		expect(days.reduce((n, d) => n + d.responses, 0)).toBe(2);
	});

	it("last month in a leap year has its 29th day", async () => {
		const r = record({
			now: () => new Date(2028, 2, 31, 13),
			discover: async () => [HANDLE_A],
			read: async () => [],
		});
		expect(await runCli([], r.deps)).toBe(EXIT_OK);
		const { days } = servedPayload(r, "last-month");
		expect(days).toHaveLength(29);
		expect(days[0]?.day).toBe("2028-02-01");
		expect(days.at(-1)?.day).toBe("2028-02-29");
	});

	it("last month in January is December of the year before", async () => {
		const r = record({
			now: () => new Date(2027, 0, 15, 13),
			discover: async () => [HANDLE_A],
			read: async () => [],
		});
		expect(await runCli([], r.deps)).toBe(EXIT_OK);
		const { days } = servedPayload(r, "last-month");
		expect(days).toHaveLength(31);
		expect(days[0]?.day).toBe("2026-12-01");
		expect(days.at(-1)?.day).toBe("2026-12-31");
	});

	it("the previous window of last month is the same number of days just before the 1st", async () => {
		// Today is 15 March; last month is February (28 days), the one before it 4-31 January.
		const at = (month: number, day: number, input: number) => {
			const r = row(`m${month}-d${day}`, input);
			r.timestamp = new Date(2026, month - 1, day, 12);
			return r;
		};
		const rows = [
			at(2, 10, 1), // last month itself: not in the previous window
			at(1, 31, 2), // previous window, last day
			at(1, 4, 4), // previous window, first day
			at(1, 3, 8), // one day too early
		];
		const r = record({
			now: () => new Date(2026, 2, 15, 13),
			discover: async () => [HANDLE_A],
			read: async () => rows,
		});
		expect(await runCli([], r.deps)).toBe(EXIT_OK);
		expect(servedPayload(r, "last-month").previous).toMatchObject({
			tokens: 2 + 4,
			responses: 2,
		});
	});

	it("today is the local calendar day from midnight to now, not the last 24 hours, and its previous window is yesterday up to the same time", async () => {
		// Local wall-clock times, so the days are the same in any zone. It is 15:00 on 15 March.
		const at = (id: string, input: number, when: Date) => {
			const x = row(id, input);
			x.timestamp = when;
			return x;
		};
		const r = record({
			now: () => new Date(2026, 2, 15, 15),
			discover: async () => [HANDLE_A],
			read: async () => [
				at("two-days-ago", 1000, new Date(2026, 2, 13, 12)),
				at("yesterday-at-noon", 10, new Date(2026, 2, 14, 12)),
				at("last-second-of-yesterday", 5000, new Date(2026, 2, 14, 23, 59, 59)),
				at("just-after-midnight", 20, new Date(2026, 2, 15, 0, 0, 1)),
				at("an-hour-ago", 40, new Date(2026, 2, 15, 14)),
			],
		});
		expect(await runCli([], r.deps)).toBe(EXIT_OK);
		const { days, previous } = servedPayload(r, "today");
		expect(days).toHaveLength(1);
		expect(days[0]).toMatchObject({
			day: "2026-03-15",
			tokens: 60,
			responses: 2,
		});
		// Yesterday's response before 15:00, not the one from late that evening, the one from two
		// days ago or today's.
		expect(previous).toMatchObject({ tokens: 10, responses: 1 });
		// Not seven days under another name: the 7-day window still holds the earlier ones.
		expect(
			servedPayload(r, "7d").days.reduce((sum, d) => sum + d.tokens, 0),
		).toBe(6070);
	});

	it("today follows the clock: a request made after midnight answers the new day", async () => {
		const evening = row("evening", 10);
		evening.timestamp = new Date(2026, 2, 15, 0, 30);
		const morning = row("morning", 5);
		morning.timestamp = new Date(2026, 2, 16, 0, 30);
		let clock = new Date(2026, 2, 15, 23, 59);
		const r = record({
			now: () => clock,
			discover: async () => [HANDLE_A],
			read: async () => [evening, morning],
		});
		expect(await runCli([], r.deps)).toBe(EXIT_OK);
		expect(servedPayload(r, "today").days.map((d) => d.day)).toEqual([
			"2026-03-15",
		]);
		clock = new Date(2026, 2, 16, 1);
		const { days, previous } = servedPayload(r, "today");
		expect(days.map((d) => [d.day, d.tokens])).toEqual([["2026-03-16", 5]]);
		expect(previous).toMatchObject({ tokens: 10, responses: 1 });
	});

	it("today's previous period is cut at the clock time of the request, and the cut moves with the clock", async () => {
		const response = (id: string, input: number, when: Date) => {
			const x = row(id, input);
			x.timestamp = when;
			return x;
		};
		let clock = new Date(2026, 2, 4, 9, 0);
		const r = record({
			now: () => clock,
			discover: async () => [HANDLE_A],
			read: async () => [
				response("early-yesterday", 10, new Date(2026, 2, 3, 8)),
				response("late-yesterday", 90, new Date(2026, 2, 3, 15)),
				response("today", 30, new Date(2026, 2, 4, 8, 30)),
			],
		});
		expect(await runCli([], r.deps)).toBe(EXIT_OK);
		expect(servedPayload(r, "today").previous).toMatchObject({
			tokens: 10,
			responses: 1,
		});
		clock = new Date(2026, 2, 4, 16, 0);
		expect(servedPayload(r, "today").previous).toMatchObject({
			tokens: 100,
			responses: 2,
		});
	});

	it("a custom range of today alone compares with the whole of the day before, not the part up to this time", async () => {
		// Only the Today preset is cut at the clock time: a range is a chosen run of whole days, and
		// the days before it are whole days too (myusage-gow.83).
		const response = (id: string, input: number, when: Date) => {
			const x = row(id, input);
			x.timestamp = when;
			return x;
		};
		const r = record({
			now: () => new Date(2026, 2, 10, 9, 0),
			discover: async () => [HANDLE_A],
			read: async () => [
				response("before-nine", 10, new Date(2026, 2, 9, 8)),
				response("after-nine", 90, new Date(2026, 2, 9, 15)),
				response("today", 30, new Date(2026, 2, 10, 8, 30)),
			],
		});
		expect(await runCli([], r.deps)).toBe(EXIT_OK);
		const range = servedPayload(r, { from: "2026-03-10", to: "2026-03-10" });
		expect(range.days.map((d) => d.tokens)).toEqual([30]);
		expect(range.previous).toMatchObject({ tokens: 100, responses: 2 });
		// The same moment as the Today preset, which is cut at 09:00.
		expect(servedPayload(r, "today").previous).toMatchObject({
			tokens: 10,
			responses: 1,
		});
	});

	it("Month to date on the 1st compares with the whole of the last day of the month before", async () => {
		const response = (id: string, input: number, when: Date) => {
			const x = row(id, input);
			x.timestamp = when;
			return x;
		};
		const r = record({
			now: () => new Date(2026, 3, 1, 9, 0),
			discover: async () => [HANDLE_A],
			read: async () => [
				response("before-nine", 10, new Date(2026, 2, 31, 8)),
				response("after-nine", 90, new Date(2026, 2, 31, 15)),
				response("today", 30, new Date(2026, 3, 1, 8, 30)),
			],
		});
		expect(await runCli([], r.deps)).toBe(EXIT_OK);
		const mtd = servedPayload(r, "mtd");
		expect(mtd.days.map((d) => d.tokens)).toEqual([30]);
		expect(mtd.previous).toMatchObject({ tokens: 100, responses: 2 });
	});

	it("serves each window's token mix: responses and the five token buckets summed over its days", async () => {
		const at = (month: number, day: number, tokens: Partial<TokenBuckets>) => {
			const r = row(`m${month}-d${day}`, 0);
			r.timestamp = new Date(2026, month - 1, day, 12);
			r.tokens = { ...r.tokens, ...tokens };
			return r;
		};
		const r = record({
			now: () => new Date(2026, 2, 15, 13),
			discover: async () => [HANDLE_A],
			read: async () => [
				at(3, 15, { input: 1, output: 2, reasoning: 4, cacheRead: 8 }),
				at(3, 14, { input: 16, cacheWrite: 32 }),
				at(3, 1, { input: 64 }), // in mtd and 30d, not 7d
				at(2, 28, { input: 128 }), // in 30d only
			],
		});
		expect(await runCli([], r.deps)).toBe(EXIT_OK);
		expect(servedPayload(r, "7d").efficiency).toEqual({
			responses: 2,
			input: 17,
			output: 2,
			reasoning: 4,
			reasoningReportedOutput: 2,
			reasoningReportedResponses: 2,
			cacheRead: 8,
			cacheWrite: 32,
			toolReportingResponses: 0,
			toolUsingResponses: 0,
			toolCalls: [],
		});
		expect(servedPayload(r, "mtd").efficiency).toMatchObject({
			responses: 3,
			input: 81,
		});
		expect(servedPayload(r, "30d").efficiency).toMatchObject({
			responses: 4,
			input: 209,
		});
	});

	it("keeps output from a source with no reasoning split out of the reasoning basis in the served payload", async () => {
		const reporting = row("with-split", 0);
		reporting.tokens = { ...reporting.tokens, output: 10, reasoning: 5 };
		const unreporting = row("no-split", 0);
		unreporting.source = "claude";
		unreporting.reasoningUnreported = true;
		unreporting.tokens = { ...unreporting.tokens, output: 1_000 };
		const r = record({
			discover: async () => [HANDLE_A],
			read: async () => [reporting, unreporting],
		});
		expect(await runCli([], r.deps)).toBe(EXIT_OK);
		expect(servedPayload(r).efficiency).toMatchObject({
			output: 1_010,
			reasoning: 5,
			reasoningReportedOutput: 10,
			reasoningReportedResponses: 1,
		});
	});

	it("serves an empty token mix, not a missing one, when a window has no responses", async () => {
		const r = record({
			discover: async () => [HANDLE_A],
			read: async () => [],
		});
		expect(await runCli([], r.deps)).toBe(EXIT_OK);
		expect(servedPayload(r).efficiency).toEqual({
			responses: 0,
			input: 0,
			output: 0,
			reasoning: 0,
			reasoningReportedOutput: 0,
			reasoningReportedResponses: 0,
			cacheRead: 0,
			cacheWrite: 0,
			toolReportingResponses: 0,
			toolUsingResponses: 0,
			toolCalls: [],
		});
	});

	it("serves each window's skills: invocations, responses and cost per skill, over the responses of sources that record them", async () => {
		const at = (
			name: string,
			day: number,
			extra: Partial<NormalizedUsageRow>,
		): NormalizedUsageRow => ({
			...row(name, 1),
			timestamp: new Date(2026, 2, day, 12),
			skillsReported: true,
			...extra,
		});
		const r = record({
			now: () => new Date(2026, 2, 15, 13),
			discover: async () => [HANDLE_A],
			read: async () => [
				at("inv", 15, { skillInvocations: ["pdf"] }),
				at("in-1", 15, { skill: "pdf" }),
				at("in-2", 14, { skill: "pdf" }),
				at("none", 15, {}),
				// A source that records no skills: in the window, but not in the coverage basis.
				{ ...row("opencode-one", 1), timestamp: new Date(2026, 2, 15, 12) },
				at("old", 1, { skill: "docx" }), // mtd and 30d, not 7d
			],
		});
		expect(await runCli([], r.deps)).toBe(EXIT_OK);
		// Every row is priced at 0.5 by the fake.
		expect(servedPayload(r, "7d").skills).toEqual({
			reportingResponses: 4,
			bySkill: [
				{ skill: "pdf", invocations: 1, responses: 2, notionalCost: 1 },
			],
		});
		expect(servedPayload(r, "30d").skills.bySkill.map((s) => s.skill)).toEqual([
			"pdf",
			"docx",
		]);
		expect(servedPayload(r, "30d").skills.reportingResponses).toBe(5);
	});

	it("serves empty skills, not missing ones, when nothing was read", async () => {
		const r = record({
			discover: async () => [HANDLE_A],
			read: async () => [],
		});
		expect(await runCli([], r.deps)).toBe(EXIT_OK);
		expect(servedPayload(r).skills).toEqual({
			reportingResponses: 0,
			bySkill: [],
		});
	});

	it("serves each window's tool use: the share of responses that called a tool and each tool's calls, by name only", async () => {
		const at = (
			name: string,
			day: number,
			extra: Partial<NormalizedUsageRow>,
		): NormalizedUsageRow => ({
			...row(name, 1),
			timestamp: new Date(2026, 2, day, 12),
			toolsReported: true,
			...extra,
		});
		const r = record({
			now: () => new Date(2026, 2, 15, 13),
			discover: async () => [HANDLE_A],
			read: async () => [
				at("two", 15, { toolCalls: ["Read", "Read"] }),
				at("one", 14, { toolCalls: ["Bash"] }),
				at("none", 15, {}),
				// A source that records no tools: in the window, but not in the basis.
				{ ...row("opencode-one", 1), timestamp: new Date(2026, 2, 15, 12) },
				at("old", 1, { toolCalls: ["Edit"] }), // in 30d, not 7d
			],
		});
		expect(await runCli([], r.deps)).toBe(EXIT_OK);
		expect(servedPayload(r, "7d").efficiency).toMatchObject({
			responses: 4,
			toolReportingResponses: 3,
			toolUsingResponses: 2,
			toolCalls: [
				{ tool: "Read", calls: 2 },
				{ tool: "Bash", calls: 1 },
			],
		});
		expect(servedPayload(r, "30d").efficiency).toMatchObject({
			toolReportingResponses: 4,
			toolUsingResponses: 3,
		});
	});

	it("serves each day's tool counts beside the days: the responses from sources that record tools, and those that called one, for the window and source asked for", async () => {
		const at = (
			name: string,
			day: number,
			extra: Partial<NormalizedUsageRow>,
		): NormalizedUsageRow => ({
			...row(name, 1),
			timestamp: new Date(2026, 2, day, 12),
			toolsReported: true,
			...extra,
		});
		const r = record({
			now: () => new Date(2026, 2, 15, 13),
			discover: async () => [HANDLE_A],
			read: async () => [
				at("two", 15, { source: "claude", toolCalls: ["Read", "Read"] }),
				at("one", 14, { source: "claude", toolCalls: ["Bash"] }),
				at("none", 14, { source: "claude" }),
				// A source that records no tools: in the day, but not in either count.
				{ ...row("opencode-one", 1), timestamp: new Date(2026, 2, 14, 12) },
			],
		});
		expect(await runCli([], r.deps)).toBe(EXIT_OK);
		const seven = servedPayload(r, "7d");
		expect(seven.toolDays.map((d) => d.day)).toEqual(
			seven.days.map((d) => d.day),
		);
		expect(seven.toolDays.slice(-3)).toEqual([
			{ day: "2026-03-13", toolReportingResponses: 0, toolUsingResponses: 0 },
			{ day: "2026-03-14", toolReportingResponses: 2, toolUsingResponses: 1 },
			{ day: "2026-03-15", toolReportingResponses: 1, toolUsingResponses: 1 },
		]);
		// The other source's responses are counted when it is asked for: with none that record tools.
		const opencode = servedPayload(r, "7d", "opencode");
		expect(
			opencode.toolDays.every(
				(d) => d.toolReportingResponses === 0 && d.toolUsingResponses === 0,
			),
		).toBe(true);
		expect(opencode.toolDays).toHaveLength(7);
	});

	it("serves each window's response latency: percentiles per model and what each source contributed", async () => {
		const at = (
			name: string,
			day: number,
			extra: Partial<NormalizedUsageRow>,
		): NormalizedUsageRow => ({
			...row(name, 1),
			timestamp: new Date(2026, 2, day, 12),
			...extra,
		});
		const r = record({
			now: () => new Date(2026, 2, 15, 13),
			discover: async () => [HANDLE_A],
			read: async () => [
				at("t1", 15, { durationMs: 1_000 }),
				at("t2", 14, { durationMs: 3_000 }),
				at("untimed", 15, {}),
				// A source with no durations at all: present in the window, "not reported".
				at("other", 15, { source: "other" }),
				at("old", 1, { durationMs: 20_000 }), // mtd and 30d, not 7d
			],
		});
		expect(await runCli([], r.deps)).toBe(EXIT_OK);
		const week = servedPayload(r, "7d").latency;
		expect(week.sources).toEqual([
			{ source: "opencode", responses: 3, timed: 2 },
			{ source: "other", responses: 1, timed: 0 },
		]);
		expect(week.byModel).toHaveLength(1);
		const [model] = week.byModel;
		expect(model).toMatchObject({
			provider: "anthropic",
			model: "claude-sonnet-4-5",
			responses: 2,
			p50: 2_000,
		});
		// Interpolated between the 1s and the 3s response.
		expect(model?.p95).toBeCloseTo(2_900, 6);
		expect(model?.p99).toBeCloseTo(2_980, 6);
		expect(week.overall?.responses).toBe(2);
		expect(week.overall?.p50).toBe(2_000);
		const thirty = servedPayload(r, "30d").latency;
		expect(thirty.byModel.map((m) => [m.responses, m.p50])).toEqual([
			[3, 3_000],
		]);
		expect(thirty.overall).toMatchObject({ responses: 3, p50: 3_000 });
		expect(thirty.sources.map((s) => [s.source, s.responses, s.timed])).toEqual(
			[
				["opencode", 4, 3],
				["other", 1, 0],
			],
		);
	});

	it("serves each window's responses and tokens by project, with a response from a source that has none under 'unknown'", async () => {
		const at = (
			name: string,
			day: number,
			extra: Partial<NormalizedUsageRow>,
		): NormalizedUsageRow => ({
			...row(name, 10),
			timestamp: new Date(2026, 2, day, 12),
			...extra,
		});
		const r = record({
			now: () => new Date(2026, 2, 15, 13),
			discover: async () => [HANDLE_A],
			read: async () => [
				at("a1", 15, { project: "/work/app" }),
				at("a2", 14, { project: "/work/app" }),
				at("none", 15, {}),
				at("old", 1, { project: "/work/old" }), // mtd and 30d, not 7d
			],
		});
		expect(await runCli([], r.deps)).toBe(EXIT_OK);
		const summary = (window: UsageWindow) =>
			servedPayload(r, window).projects.map((entry) => [
				entry.project,
				entry.responses,
				entry.tokens,
			]);
		expect(summary("7d")).toEqual([
			["/work/app", 2, 20],
			["unknown", 1, 10],
		]);
		expect(summary("30d")).toEqual([
			["/work/app", 2, 20],
			["/work/old", 1, 10],
			["unknown", 1, 10],
		]);
	});

	it("serves each window's costliest sessions with their project, models and totals", async () => {
		const at = (
			name: string,
			day: number,
			extra: Partial<NormalizedUsageRow>,
		): NormalizedUsageRow => ({
			...row(name, 10),
			timestamp: new Date(2026, 2, day, 12),
			...extra,
		});
		const r = record({
			now: () => new Date(2026, 2, 15, 13),
			discover: async () => [HANDLE_A],
			read: async () => [
				at("a1", 15, { sessionId: "big", project: "/work/app" }),
				at("a2", 14, { sessionId: "big", project: "/work/app" }),
				at("b1", 15, { sessionId: "small" }),
				at("o1", 1, { sessionId: "old", project: "/work/old" }), // mtd and 30d, not 7d
			],
		});
		expect(await runCli([], r.deps)).toBe(EXIT_OK);
		const summary = (window: UsageWindow) =>
			servedPayload(r, window).sessions.map((entry) => [
				entry.sessionId,
				entry.project,
				entry.responses,
				entry.tokens,
				entry.models.map((m) => m.model),
			]);
		expect(summary("7d")).toEqual([
			["big", "/work/app", 2, 20, ["claude-sonnet-4-5"]],
			["small", "unknown", 1, 10, ["claude-sonnet-4-5"]],
		]);
		expect(summary("30d").map((entry) => entry[0])).toEqual([
			"big",
			"old",
			"small",
		]);
		// The data route says how many sessions each window had, beside the ones it lists.
		expect(servedPayload(r, "7d").sessionCount).toBe(2);
		expect(servedPayload(r, "30d").sessionCount).toBe(3);
	});

	it("serves each window's breakdown by day, source and model, for the CSV export", async () => {
		const at = (
			name: string,
			day: number,
			extra: Partial<NormalizedUsageRow>,
		): NormalizedUsageRow => ({
			...row(name, 10),
			timestamp: new Date(2026, 2, day, 12),
			...extra,
		});
		const r = record({
			now: () => new Date(2026, 2, 15, 13),
			discover: async () => [HANDLE_A],
			read: async () => [
				at("a1", 15, { source: "claude" }),
				at("a2", 15, { source: "claude" }),
				at("a3", 15, { source: "codex" }),
				at("old", 1, {}), // mtd and 30d, not 7d
			],
		});
		expect(await runCli([], r.deps)).toBe(EXIT_OK);
		const summary = (window: UsageWindow) =>
			servedPayload(r, window).breakdown.map((entry) => [
				entry.day,
				entry.source,
				entry.responses,
			]);
		expect(summary("7d")).toEqual([
			["2026-03-15", "claude", 2],
			["2026-03-15", "codex", 1],
		]);
		expect(summary("30d")).toEqual([
			["2026-03-01", "opencode", 1],
			["2026-03-15", "claude", 2],
			["2026-03-15", "codex", 1],
		]);
	});

	it("serves empty latency, not missing latency, when nothing was read", async () => {
		const r = record({
			discover: async () => [HANDLE_A],
			read: async () => [],
		});
		expect(await runCli([], r.deps)).toBe(EXIT_OK);
		expect(servedPayload(r).latency).toEqual({
			sources: [],
			byModel: [],
			overall: null,
			buckets: [0, 0, 0, 0, 0, 0, 0],
			byCacheBehavior: cacheLatency(),
		});
	});

	it("serves the totals of the previous window of the same length beside each window", async () => {
		// Local wall-clock times, so the days are the same in any zone. Today is 15 March.
		const at = (month: number, day: number, input: number) => {
			const r = row(`m${month}-d${day}`, input);
			r.timestamp = new Date(2026, month - 1, day, 12);
			return r;
		};
		const rows = [
			at(3, 15, 10), // today: in every window
			at(3, 9, 20), // 7d window starts 9 Mar
			at(3, 8, 40), // previous 7d: 2-8 Mar
			at(3, 2, 80), // previous 7d, first day
			at(3, 1, 160), // before it, but inside mtd
			at(2, 28, 320), // previous mtd: 14-28 Feb
			at(2, 14, 640), // previous mtd, first day
			at(2, 13, 1280), // previous 30d: 15 Jan - 13 Feb
		];
		const r = record({
			now: () => new Date(2026, 2, 15, 13),
			discover: async () => [HANDLE_A],
			read: async () => rows,
		});
		expect(await runCli([], r.deps)).toBe(EXIT_OK);
		const previous = (window: UsageWindow) => servedPayload(r, window).previous;
		// The fake prices every row at 0.5, so two rows are worth 1.
		expect(previous("7d")).toMatchObject({
			tokens: 40 + 80,
			responses: 2,
			notionalCost: 1,
		});
		expect(previous("mtd")).toMatchObject({
			tokens: 320 + 640,
			responses: 2,
		});
		expect(previous("30d")).toMatchObject({ tokens: 1280, responses: 1 });
		// Nothing 90 days back of the 90 days: an empty previous window, not a missing one.
		expect(previous("90d")).toEqual({
			notionalCost: 0,
			tokens: 0,
			responses: 0,
		});
	});

	describe("a custom date range", () => {
		// Local wall-clock times, so the days are the same in any zone. Today is 15 March; the
		// range is 4-10 March (7 days, both ends in), and the one before it is 25 Feb - 3 Mar.
		const at = (month: number, day: number, input: number, session: string) => {
			const r = row(`m${month}-d${day}`, input);
			// 10 March is late in the evening, the rest just after midnight.
			const hour = month === 3 && day === 10 ? 23 : 0;
			r.timestamp = new Date(2026, month - 1, day, hour, 30);
			r.sessionId = session;
			// What the other sections read, so each can be told to follow the range: a folder, a
			// duration and a skill, each named for the session.
			r.project = `/work/${session}`;
			r.durationMs = input * 100;
			r.skillsReported = true;
			r.skill = session;
			return r;
		};
		const rows = () => [
			at(3, 15, 1, "today"), // after the range
			at(3, 11, 2, "after"), // the day after it
			at(3, 10, 4, "last"), // the last day, late in the evening: in
			at(3, 4, 8, "first"), // the first day, just after midnight: in
			at(3, 3, 16, "prev-last"), // the day before: previous range, last day
			at(2, 25, 32, "prev-first"), // previous range, first day
			at(2, 24, 64, "before-prev"), // before the previous range
		];
		const range = { from: "2026-03-04", to: "2026-03-10" };
		const serve = async () => {
			const r = record({
				now: () => new Date(2026, 2, 15, 13),
				discover: async () => [HANDLE_A],
				read: async () => rows(),
			});
			expect(await runCli([], r.deps)).toBe(EXIT_OK);
			return r;
		};
		const served = (r: Recorded, selection: UsageWindow | DateRange) =>
			JSON.parse(
				r.served?.site.data(selection, null) ?? "null",
			) as UsagePayload;

		it("serves one day per day of the range, end included, oldest first", async () => {
			const r = await serve();
			const { days } = served(r, range);
			expect(days.map((d) => d.day)).toEqual([
				"2026-03-04",
				"2026-03-05",
				"2026-03-06",
				"2026-03-07",
				"2026-03-08",
				"2026-03-09",
				"2026-03-10",
			]);
			expect(days.map((d) => d.tokens)).toEqual([8, 0, 0, 0, 0, 0, 4]);
		});

		it("checks a range's end against the clock the server was given, so a day not yet reached is a 400", async () => {
			const r = await serve();
			const site = r.served?.site as Site;
			const ask = (query: string) =>
				reply("GET", `${DATA_PATH}?${query}`, "127.0.0.1:1", site);
			// The clock says 15 March: the 15th is today, the 20th is the future.
			expect(
				(await ask("window=custom&from=2026-03-10&to=2026-03-15")).status,
			).toBe(200);
			const future = await ask("window=custom&from=2026-03-10&to=2026-03-20");
			expect(future.status).toBe(400);
			expect(future.body.toString()).toMatch(/future/i);
		});

		it("serves a single day", async () => {
			const r = await serve();
			const { days } = served(r, { from: "2026-03-10", to: "2026-03-10" });
			expect(days.map((d) => [d.day, d.tokens])).toEqual([["2026-03-10", 4]]);
		});

		it("compares against the range of the same length just before it", async () => {
			const r = await serve();
			// 25 Feb - 3 Mar: the two rows worth 0.5 each; nothing from the 24th or the 11th.
			expect(served(r, range).previous).toEqual({
				notionalCost: 1,
				tokens: 16 + 32,
				responses: 2,
			});
			// A range ending in the past is compared with the one just before it, not with today's.
			const earlier = served(r, { from: "2026-02-25", to: "2026-02-25" });
			expect(earlier.days.map((d) => d.tokens)).toEqual([32]);
			expect(earlier.previous).toMatchObject({ tokens: 64, responses: 1 });
		});

		it("every section follows the range, not just the daily chart", async () => {
			const r = await serve();
			const payload = served(r, range);
			expect(payload.sessions.map((s) => s.sessionId).sort()).toEqual([
				"first",
				"last",
			]);
			expect(payload.efficiency.responses).toBe(2);
			expect(payload.projects.map((p) => p.project).sort()).toEqual([
				"/work/first",
				"/work/last",
			]);
			expect(payload.latency.sources).toEqual([
				{ source: "opencode", responses: 2, timed: 2 },
			]);
			expect(payload.latency.byModel.map((m) => m.responses)).toEqual([2]);
			expect(payload.skills.reportingResponses).toBe(2);
			expect(payload.skills.bySkill.map((k) => k.skill).sort()).toEqual([
				"first",
				"last",
			]);
			expect(payload.breakdown.map((b) => b.day)).toEqual([
				"2026-03-04",
				"2026-03-10",
			]);
		});
	});

	it("measures every data request from the clock at that moment, not from when the server started", async () => {
		const evening = row("evening", 10);
		evening.timestamp = new Date(2026, 2, 15, 12);
		// Inside the previous 7 days once it is the 16th (3-9 Mar), outside it on the 15th (2-8 Mar).
		const earlier = row("earlier", 5);
		earlier.timestamp = new Date(2026, 2, 9, 12);
		let clock = new Date(2026, 2, 15, 23, 59);
		const r = record({
			now: () => clock,
			discover: async () => [HANDLE_A],
			read: async () => [evening, earlier],
		});
		expect(await runCli([], r.deps)).toBe(EXIT_OK);
		expect(servedPayload(r, "7d").days.at(-1)).toMatchObject({
			day: "2026-03-15",
			tokens: 10,
		});
		expect(servedPayload(r, "7d").previous.tokens).toBe(0);

		clock = new Date(2026, 2, 16, 0, 1);
		const { days, previous } = servedPayload(r, "7d");
		expect(previous).toMatchObject({ tokens: 5, responses: 1 });
		expect(days).toHaveLength(7);
		expect(days.map((d) => d.day)).toEqual([
			"2026-03-10",
			"2026-03-11",
			"2026-03-12",
			"2026-03-13",
			"2026-03-14",
			"2026-03-15",
			"2026-03-16",
		]);
		expect(days.at(-1)?.tokens).toBe(0);
		expect(days.at(-2)?.tokens).toBe(10);
	});

	it("reads the clock once per data request, so a request at midnight never mixes two days", async () => {
		const at = (month: number, day: number, input: number) => {
			const x = row(`m${month}-d${day}`, input);
			x.timestamp = new Date(2026, month - 1, day, 12);
			return x;
		};
		let clock = new Date(2026, 2, 15, 23, 59, 59);
		let advancing = false;
		const r = record({
			// Once switched on, every read of the clock moves it a day on: a request that reads it
			// twice would measure its window from one day and the previous window from the next.
			now: () => {
				const reading = clock;
				if (advancing) clock = new Date(2026, 2, clock.getDate() + 1, 0, 0, 1);
				return reading;
			},
			discover: async () => [HANDLE_A],
			read: async () => [at(3, 15, 10), at(3, 8, 40), at(3, 2, 80)],
		});
		expect(await runCli([], r.deps)).toBe(EXIT_OK);
		advancing = true;
		const { days, previous } = servedPayload(r, "7d");
		expect(days.map((d) => d.day)).toEqual([
			"2026-03-09",
			"2026-03-10",
			"2026-03-11",
			"2026-03-12",
			"2026-03-13",
			"2026-03-14",
			"2026-03-15",
		]);
		// 2-8 Mar, adjacent to 9-15 Mar: both of its rows, none of today's.
		expect(previous).toMatchObject({ tokens: 40 + 80, responses: 2 });
	});

	it("prints the URL before trying to open the browser, so it's visible even if opening hangs", async () => {
		const r = record({
			openBrowser: async () => {
				expect(r.stdout).toContain(`Serving at ${SERVER_URL}`);
				r.calls.push("open (after url printed)");
			},
		});
		await runCli([], r.deps);
		expect(r.calls.at(-1)).toBe("open (after url printed)");
	});
});

describe("runCli: flags", () => {
	it("--refresh-prices reaches price() as refresh: true", async () => {
		const r = record();
		expect(await runCli(["--refresh-prices"], r.deps)).toBe(EXIT_OK);
		expect(r.priceOptions).toEqual({ refresh: true, noPriceRefresh: false });
	});

	it("--no-price-refresh reaches price() as noPriceRefresh: true", async () => {
		const r = record();
		expect(await runCli(["--no-price-refresh"], r.deps)).toBe(EXIT_OK);
		expect(r.priceOptions).toEqual({ refresh: false, noPriceRefresh: true });
	});

	it("--refresh-prices and --no-price-refresh combine: both reach price() set, since they answer different questions", async () => {
		const r = record();
		expect(
			await runCli(["--refresh-prices", "--no-price-refresh"], r.deps),
		).toBe(EXIT_OK);
		expect(r.priceOptions).toEqual({ refresh: true, noPriceRefresh: true });
	});

	it("--no-open serves but never touches the browser", async () => {
		const r = record();
		expect(await runCli(["--no-open"], r.deps)).toBe(EXIT_OK);
		expect(r.opened).toBeUndefined();
		expect(r.calls.some((c) => c.startsWith("open"))).toBe(false);
		expect(r.stdout).toContain(`Serving at ${SERVER_URL}`);
	});

	it("--port <n> is passed through to serve()", async () => {
		const r = record();
		expect(await runCli(["--port", "8123"], r.deps)).toBe(EXIT_OK);
		expect(r.served?.port).toBe(8123);
	});

	it("--help prints USAGE to stdout, exits 0, and does nothing else", async () => {
		const r = record();
		expect(await runCli(["--help"], r.deps)).toBe(EXIT_OK);
		expect(r.stdout).toBe(USAGE);
		expect(r.stderr).toBe("");
		expect(r.calls).toEqual([]);
	});

	it.each([["--version"], ["-v"]])(
		"%s prints the package version and a newline to stdout, exits 0, and starts no scan, price fetch, server or browser",
		async (flag) => {
			const r = record();
			expect(await runCli([flag], r.deps)).toBe(EXIT_OK);
			expect(r.stdout).toBe("1.2.3\n");
			expect(r.stderr).toBe("");
			// Every other dep records itself in `calls` (loadAssets, discover, read, price, serve,
			// openBrowser), so this list being only the package.json read is the proof none ran.
			expect(r.calls).toEqual(["readPackageJson"]);
		},
	);

	it("--version needs nothing the Node floor provides, so it works on an older Node", async () => {
		const r = record({ nodeVersion: "18.0.0" });
		expect(await runCli(["--version"], r.deps)).toBe(EXIT_OK);
		expect(r.stdout).toBe("1.2.3\n");
		expect(r.stderr).toBe("");
	});

	it.each([
		[["--help", "--version"]],
		[["--version", "--help"]],
		[["-v", "-h"]],
	])("%j prints the help, not the version: --help wins", async (argv) => {
		const r = record();
		expect(await runCli(argv, r.deps)).toBe(EXIT_OK);
		expect(r.stdout).toBe(USAGE);
		expect(r.stderr).toBe("");
		expect(r.calls).toEqual([]);
	});

	it.each([["--no-open"], ["--refresh-prices"]])(
		"--version with another valid flag (%s) still just prints the version, with no scan or price fetch",
		async (flag) => {
			const r = record();
			expect(await runCli([flag, "--version"], r.deps)).toBe(EXIT_OK);
			expect(r.stdout).toBe("1.2.3\n");
			expect(r.stderr).toBe("");
			expect(r.calls).toEqual(["readPackageJson"]);
		},
	);

	it("--version with an unknown flag is still a usage error (exit 2) and reads nothing", async () => {
		const r = record();
		expect(await runCli(["--version", "--bogus"], r.deps)).toBe(EXIT_USAGE);
		expect(r.stderr).toContain("--bogus");
		expect(r.stdout).toBe("");
		expect(r.calls).toEqual([]);
	});

	it("--version when package.json can't be read names the problem on stderr, exits 1, prints nothing to stdout", async () => {
		const r = record({
			readPackageJson: async () => {
				throw new Error("ENOENT: no such file");
			},
		});
		expect(await runCli(["--version"], r.deps)).toBe(EXIT_FAILURE);
		expect(r.stderr).toBe(
			"my-usage: couldn't read its own version (ENOENT: no such file)\n",
		);
		expect(r.stdout).toBe("");
		expect(r.calls).toEqual([]);
	});

	it("--version when package.json has no usable version fails the same way", async () => {
		const r = record({ readPackageJson: async () => '{"name":"x"}' });
		expect(await runCli(["--version"], r.deps)).toBe(EXIT_FAILURE);
		expect(r.stderr).toContain("couldn't read its own version");
		expect(r.stderr).toContain('no "version" string');
		expect(r.stdout).toBe("");
	});

	it("a bad flag prints the usage error to stderr, exits 2, and does nothing else", async () => {
		const r = record();
		expect(await runCli(["--bogus"], r.deps)).toBe(EXIT_USAGE);
		expect(r.stderr).toContain("--bogus");
		expect(r.stderr).toContain("Run my-usage --help for usage.");
		expect(r.stderr.endsWith("\n")).toBe(true);
		expect(r.stdout).toBe("");
		expect(r.calls).toEqual([]);
	});
});

describe("runCli: Node preflight", () => {
	it("an older Node prints the upgrade message, exits 1, and never touches the reader", async () => {
		const r = record({ nodeVersion: "20.11.1" });
		expect(await runCli([], r.deps)).toBe(EXIT_FAILURE);
		expect(r.stderr).toContain("my-usage needs Node 26.13.0 or newer");
		expect(r.stderr).toContain("This is Node 20.11.1");
		expect(r.calls).toEqual([]);
	});

	it("--help still works on an older Node (it needs nothing the floor provides)", async () => {
		const r = record({ nodeVersion: "18.0.0" });
		expect(await runCli(["--help"], r.deps)).toBe(EXIT_OK);
		expect(r.stdout).toBe(USAGE);
	});

	it("a usage error is reported before the Node preflight", async () => {
		const r = record({ nodeVersion: "18.0.0" });
		expect(await runCli(["--bogus"], r.deps)).toBe(EXIT_USAGE);
		expect(r.stderr).not.toContain("needs Node");
	});
});

describe("runCli: no data", () => {
	it("no database found -> a hint on stderr, an empty page still served, exit 0", async () => {
		const r = record({ discover: async () => [] });
		expect(await runCli([], r.deps)).toBe(EXIT_OK);
		// Hardcoded, not built from the imported NO_DATA_HINT constant (myusage-4xu.76): a
		// self-comparison against the same constant would still pass if its wording were gutted.
		expect(r.stderr).toBe(
			"my-usage: no usage data found - looked for opencode under $XDG_DATA_HOME/opencode (or " +
				"~/.local/share/opencode when XDG_DATA_HOME is unset) and for Claude Code under " +
				"$CLAUDE_CONFIG_DIR/projects (or ~/.claude/projects when it is unset) and for Codex CLI " +
				"under $CODEX_HOME/sessions and $CODEX_HOME/archived_sessions (or ~/.codex/sessions and " +
				"~/.codex/archived_sessions when it is unset). If opencode " +
				"keeps its data somewhere else, point OPENCODE_DB at the file.\n",
		);
		expect(r.calls).toEqual([
			"loadAssets",
			"price 0",
			"serve 0",
			`open ${SERVER_URL}`,
		]);
		// Exactly the summary and the serving line: no pre-1.3.16 note when nothing was read.
		expect(r.stdout).toBe(
			"my-usage: 0 responses in the last 30 days (0 scanned in total)\n" +
				`Serving at ${SERVER_URL} - press Ctrl+C to stop.\n`,
		);
		// Still a full, zero-filled window: the page draws an empty chart, not an error.
		expect(servedPayload(r).days).toHaveLength(30);
		expect(servedModels(r)).toEqual([]);
		expect(servedPayload(r).skipped).toEqual({ skipped: 0, total: 0 });
	});
});

describe("runCli: the pre-1.3.16 note (myusage-gow.44)", () => {
	// Pinned to literal text, not the exported constant, so gutting its wording fails.
	const NOTE =
		"Note: usage from before opencode v1.3.16 may be over-billed on reasoning-heavy models " +
		"(OpenAI, Gemini) - an old bug double-counted reasoning tokens, and there's no way to spot " +
		"or correct affected rows after the fact.\n";
	const from = (source: string, id: string): NormalizedUsageRow => ({
		...row(id, 10),
		source,
	});
	const runWith = async (rows: NormalizedUsageRow[]): Promise<Recorded> => {
		const r = record({
			discover: async () => [HANDLE_A],
			read: async () => rows,
		});
		expect(await runCli([], r.deps)).toBe(EXIT_OK);
		return r;
	};
	const noteCount = (stdout: string) => stdout.split(NOTE).length - 1;

	it("a run of only Claude Code and Codex responses prints no note", async () => {
		const r = await runWith([from("claude", "c1"), from("codex", "x1")]);
		expect(r.stdout).toBe(
			"my-usage: 2 responses in the last 30 days (2 scanned in total)\n" +
				`Serving at ${SERVER_URL} - press Ctrl+C to stop.\n`,
		);
	});

	it("a run with at least one opencode response prints the note once, after the summary", async () => {
		const r = await runWith([
			from("claude", "c1"),
			from("opencode", "o1"),
			from("opencode", "o2"),
		]);
		expect(r.stdout).toBe(
			"my-usage: 3 responses in the last 30 days (3 scanned in total)\n" +
				NOTE +
				`Serving at ${SERVER_URL} - press Ctrl+C to stop.\n`,
		);
	});

	it("counts an opencode response outside the window, so the note is printed once", async () => {
		const old = from("opencode", "o-old");
		old.timestamp = new Date(Date.now() - 60 * 24 * 60 * 60 * 1000);
		const r = await runWith([from("claude", "c1"), old]);
		expect(r.stdout).toBe(
			"my-usage: 1 response in the last 30 days (2 scanned in total)\n" +
				NOTE +
				`Serving at ${SERVER_URL} - press Ctrl+C to stop.\n`,
		);
	});

	it("adding one opencode response to the same run flips the note from absent to present", async () => {
		const without = await runWith([from("claude", "c1"), from("codex", "x1")]);
		const withOne = await runWith([
			from("claude", "c1"),
			from("codex", "x1"),
			from("opencode", "o1"),
		]);
		expect(noteCount(without.stdout)).toBe(0);
		expect(noteCount(withOne.stdout)).toBe(1);
	});
});

describe("runCli: failures", () => {
	it("a failing discover() -> its message on stderr, exit 1, nothing served", async () => {
		const r = record({
			discover: () =>
				Promise.reject(
					new Error(
						"OPENCODE_DB is set to /nope/opencode.db but that file does not exist",
					),
				),
		});
		expect(await runCli([], r.deps)).toBe(EXIT_FAILURE);
		expect(r.stderr).toBe(
			"my-usage: OPENCODE_DB is set to /nope/opencode.db but that file does not exist\n",
		);
		expect(r.served).toBeUndefined();
		expect(r.stdout).toBe("");
	});

	it("a single discovered database's read() rejecting -> a named warning, exit 1 (myusage-4xu.97)", async () => {
		const r = record({
			discover: async () => {
				r.calls.push("discover");
				return [HANDLE_A];
			},
			read: (handle) => {
				r.calls.push(`read ${handle.path}`);
				return Promise.reject(new Error(`Cannot read ${handle.path}: boom`));
			},
		});
		expect(await runCli([], r.deps)).toBe(EXIT_FAILURE);
		expect(r.stderr).toBe(
			`my-usage: couldn't read ${HANDLE_A.path} (Cannot read ${HANDLE_A.path}: boom) - skipping it.\n` +
				"my-usage: every discovered usage file failed to read - nothing to show.\n",
		);
		expect(r.calls).toEqual([
			"loadAssets",
			"discover",
			`read ${HANDLE_A.path}`,
		]);
		expect(r.served).toBeUndefined();
		expect(r.stdout).toBe("");
	});

	it("every database's read() rejecting -> a named warning per database, exit 1, nothing served (myusage-4xu.97)", async () => {
		const r = record({
			read: (handle) => {
				r.calls.push(`read ${handle.path}`);
				return Promise.reject(new Error(`Cannot read ${handle.path}: boom`));
			},
		});
		expect(await runCli([], r.deps)).toBe(EXIT_FAILURE);
		expect(r.stderr).toBe(
			`my-usage: couldn't read ${HANDLE_A.path} (Cannot read ${HANDLE_A.path}: boom) - skipping it.\n` +
				`my-usage: couldn't read ${HANDLE_B.path} (Cannot read ${HANDLE_B.path}: boom) - skipping it.\n` +
				"my-usage: every discovered usage file failed to read - nothing to show.\n",
		);
		expect(r.calls).toEqual([
			"loadAssets",
			"discover",
			`read ${HANDLE_A.path}`,
			`read ${HANDLE_B.path}`,
		]);
		expect(r.served).toBeUndefined();
		expect(r.stdout).toBe("");
	});

	it("one of several databases' read() rejecting (matching PR #87's V2-only shape) -> a named warning for it, the rest still render and aggregate, exit 0 (myusage-4xu.95)", async () => {
		const v2OnlyMessage =
			`Cannot read ${HANDLE_B.path}: found 3 assistant usage row(s) in ` +
			'"session_message" but none in "message" - this database looks like it was ' +
			"written by opencode's V2 (2.0-preview) schema, which this reader does not read yet.";
		const r = record({
			read: async (handle) => {
				r.calls.push(`read ${handle.path}`);
				if (handle === HANDLE_B) {
					return Promise.reject(new Error(v2OnlyMessage));
				}
				return [row("a1", 10), row("a2", 20)];
			},
		});
		expect(await runCli([], r.deps)).toBe(EXIT_OK);
		expect(r.stderr).toBe(
			`my-usage: couldn't read ${HANDLE_B.path} (${v2OnlyMessage}) - skipping it, continuing with what's left.\n`,
		);
		// The good database's rows still reached price() and, from there, the rendered page -
		// the whole point of catching the bad database's rejection per-handle instead of letting
		// it abort the shared Promise.all.
		expect(r.calls).toContain("price 2");
		expect(r.stdout).toContain(
			"my-usage: 2 responses in the last 30 days (2 scanned in total)",
		);
		// myusage-4xu.96: the call log and stdout count alone don't prove the surviving rows ever
		// reached the page - a mutation that served empty data while still counting 2 scanned rows
		// would pass the assertions above untouched. Assert on the actually-served payload too.
		expect(servedModels(r)).toEqual(["claude-sonnet-4-5"]);
		expect(servedPayload(r).days.at(-1)?.responses).toBe(2);
	});

	it("names the skipped count on the served page itself, not just on stderr, when one of several databases fails to read (myusage-4xu.98)", async () => {
		// Deliberately asymmetric shape (myusage-4xu.103): 3 handles, 1 failed, 4 rows total, so
		// handles.length (3) can't be confused with rows.length (4) or the ok-count (2) - a wrong
		// denominator, or an inverted ok/failed filter, changes the number this test checks.
		const r = record({
			discover: async () => {
				r.calls.push("discover");
				return [HANDLE_A, HANDLE_B, HANDLE_C];
			},
			read: async (handle) => {
				r.calls.push(`read ${handle.path}`);
				if (handle === HANDLE_B) {
					return Promise.reject(new Error(`Cannot read ${handle.path}: boom`));
				}
				return handle === HANDLE_A
					? [row("a1", 10), row("a2", 20)]
					: [row("c1", 10), row("c2", 20)];
			},
		});
		expect(await runCli([], r.deps)).toBe(EXIT_OK);
		expect(servedPayload(r).skipped).toEqual({ skipped: 1, total: 3 });
	});

	it("a port already in use -> the server's remedy message, exit 1, no browser", async () => {
		const r = record({
			serve: () =>
				Promise.reject(
					new Error("port 8123 is already in use on 127.0.0.1 - pick another"),
				),
		});
		expect(await runCli(["--port", "8123"], r.deps)).toBe(EXIT_FAILURE);
		expect(r.stderr).toBe(
			"my-usage: port 8123 is already in use on 127.0.0.1 - pick another\n",
		);
		expect(r.opened).toBeUndefined();
		expect(r.stdout).toBe("");
	});

	it("a missing frontend build -> its message on stderr, exit 1, before any scanning", async () => {
		const r = record({
			loadAssets: () =>
				Promise.reject(new Error("the dashboard's frontend build is missing")),
		});
		expect(await runCli([], r.deps)).toBe(EXIT_FAILURE);
		expect(r.stderr).toBe(
			"my-usage: the dashboard's frontend build is missing\n",
		);
		expect(r.calls).toEqual([]);
		expect(r.served).toBeUndefined();
	});

	it("a non-Error rejection is still reported as text", async () => {
		const r = record({ discover: () => Promise.reject("plain string") });
		expect(await runCli([], r.deps)).toBe(EXIT_FAILURE);
		expect(r.stderr).toBe("my-usage: plain string\n");
	});

	it("a browser that won't open is a warning naming the URL, and still exit 0 - the server is up", async () => {
		const r = record({
			openBrowser: () =>
				Promise.reject(
					Object.assign(new Error("spawn xdg-open ENOENT"), { code: "ENOENT" }),
				),
		});
		expect(await runCli([], r.deps)).toBe(EXIT_OK);
		expect(r.stdout).toContain(`Serving at ${SERVER_URL}`);
		expect(r.stderr).toBe(
			`my-usage: couldn't open a browser (spawn xdg-open ENOENT) - open ${SERVER_URL} yourself.\n`,
		);
	});
});

describe("errorMessage", () => {
	it("an Error -> its message", () => {
		expect(errorMessage(new Error("boom"))).toBe("boom");
	});

	it("anything else -> String() of it", () => {
		expect(errorMessage("text")).toBe("text");
		expect(errorMessage(42)).toBe("42");
		expect(errorMessage(undefined)).toBe("undefined");
	});
});

describe("runCli: bounded reads (myusage-gow.10)", () => {
	it("never has more than READ_CONCURRENCY handles being read at once, and still reads them all", async () => {
		const handles = Array.from(
			{ length: READ_CONCURRENCY * 5 + 3 },
			(_, i): SourceHandle => ({ source: "claude", path: `/t/${i}.jsonl` }),
		);
		let inFlight = 0;
		let maxInFlight = 0;
		const started: string[] = [];
		const r = record({
			discover: async () => handles,
			read: async (handle) => {
				started.push(handle.path);
				inFlight++;
				maxInFlight = Math.max(maxInFlight, inFlight);
				// Yield a few turns so concurrent reads genuinely overlap.
				for (let i = 0; i < 3; i++) await new Promise((r) => setImmediate(r));
				inFlight--;
				return [{ ...row(handle.path, 1), source: "claude" }];
			},
		});

		const code = await runCli([], r.deps);

		expect(code).toBe(EXIT_OK);
		expect(maxInFlight).toBe(READ_CONCURRENCY);
		expect(started.sort()).toEqual(handles.map((h) => h.path).sort());
		expect(r.calls).toContain(`price ${handles.length}`);
		expect(servedPayload(r).skipped).toEqual({
			skipped: 0,
			total: handles.length,
		});
	});

	it("keeps rows in discovery order however the reads finish", async () => {
		const handles = [0, 1, 2].map(
			(i): SourceHandle => ({ source: "claude", path: `/t/${i}.jsonl` }),
		);
		let priced: string[] = [];
		const r = record({
			discover: async () => handles,
			read: async (handle) => {
				// The first handle finishes last.
				const turns = handle === handles[0] ? 5 : 0;
				for (let i = 0; i < turns; i++)
					await new Promise((r) => setImmediate(r));
				return [row(handle.path, 1)];
			},
			price: async (rows) => {
				priced = rows.map((x) => x.messageId);
				return rows.map(
					(x): PricedRow => ({
						...x,
						notionalCost: 0,
						unpriced: false,
						rateCard: cardOf(x),
					}),
				);
			},
		});

		await runCli([], r.deps);

		expect(priced).toEqual(handles.map((h) => h.path));
	});
});

describe("runCli: a response copied across transcripts (myusage-gow.9)", () => {
	const TRANSCRIPT_1: SourceHandle = { source: "claude", path: "/p/one.jsonl" };
	const TRANSCRIPT_2: SourceHandle = { source: "claude", path: "/p/two.jsonl" };

	function claudeRow(
		messageId: string,
		sessionId: string,
		output: number,
		durationMs?: number,
	): NormalizedUsageRow {
		return {
			...row(messageId, 10),
			source: "claude",
			sessionId,
			tokens: { ...row(messageId, 10).tokens, output },
			...(durationMs === undefined ? {} : { durationMs }),
		};
	}

	it("prices and counts a message id seen in two transcripts of one source once", async () => {
		let priced: NormalizedUsageRow[] = [];
		const r = record({
			discover: async () => [TRANSCRIPT_1, TRANSCRIPT_2],
			read: async (handle) =>
				handle === TRANSCRIPT_1
					? [claudeRow("m1", "one", 5), claudeRow("m2", "one", 5)]
					: [claudeRow("m2", "two", 5), claudeRow("m3", "two", 5)],
			price: async (rows) => {
				priced = rows;
				return rows.map(
					(x): PricedRow => ({
						...x,
						notionalCost: 1,
						unpriced: false,
						rateCard: cardOf(x),
					}),
				);
			},
		});

		await runCli([], r.deps);

		expect(priced.map((x) => x.messageId)).toEqual(["m1", "m2", "m3"]);
		expect(servedPayload(r).days.at(-1)).toMatchObject({ responses: 3 });
		expect(r.stdout).toContain("3 responses in the last 30 days (3 scanned");
	});

	it("keeps the copy with the fuller output when the copies disagree", async () => {
		let priced: NormalizedUsageRow[] = [];
		const r = record({
			discover: async () => [TRANSCRIPT_1, TRANSCRIPT_2],
			read: async (handle) =>
				handle === TRANSCRIPT_1
					? [claudeRow("m1", "one", 3)]
					: [claudeRow("m1", "two", 9)],
			price: async (rows) => {
				priced = rows;
				return rows.map(
					(x): PricedRow => ({
						...x,
						notionalCost: 1,
						unpriced: false,
						rateCard: cardOf(x),
					}),
				);
			},
		});

		await runCli([], r.deps);

		expect(priced).toHaveLength(1);
		expect(priced[0]).toMatchObject({ sessionId: "two" });
		expect(priced[0]?.tokens.output).toBe(9);
	});

	it("keeps the first copy when the copies report the same output", async () => {
		let priced: NormalizedUsageRow[] = [];
		const r = record({
			discover: async () => [TRANSCRIPT_1, TRANSCRIPT_2],
			read: async (handle) =>
				handle === TRANSCRIPT_1
					? [claudeRow("m1", "one", 4)]
					: [claudeRow("m1", "two", 4)],
			price: async (rows) => {
				priced = rows;
				return rows.map(
					(x): PricedRow => ({
						...x,
						notionalCost: 1,
						unpriced: false,
						rateCard: cardOf(x),
					}),
				);
			},
		});

		await runCli([], r.deps);

		expect(priced.map((x) => x.sessionId)).toEqual(["one"]);
	});

	it("keeps the first copy when tied copies both have a duration", async () => {
		let priced: NormalizedUsageRow[] = [];
		const r = record({
			discover: async () => [TRANSCRIPT_1, TRANSCRIPT_2],
			read: async (handle) =>
				handle === TRANSCRIPT_1
					? [claudeRow("m1", "one", 4, 100)]
					: [claudeRow("m1", "two", 4, 900)],
			price: async (rows) => {
				priced = rows;
				return rows.map(
					(x): PricedRow => ({
						...x,
						notionalCost: 1,
						unpriced: false,
						rateCard: cardOf(x),
					}),
				);
			},
		});

		await runCli([], r.deps);

		expect(priced.map((x) => [x.sessionId, x.durationMs])).toEqual([
			["one", 100],
		]);
	});

	it("prefers the fuller output to a duration when only the shorter copy has one", async () => {
		let priced: NormalizedUsageRow[] = [];
		const r = record({
			discover: async () => [TRANSCRIPT_1, TRANSCRIPT_2],
			read: async (handle) =>
				handle === TRANSCRIPT_1
					? [claudeRow("m1", "one", 9)]
					: [claudeRow("m1", "two", 3, 500)],
			price: async (rows) => {
				priced = rows;
				return rows.map(
					(x): PricedRow => ({
						...x,
						notionalCost: 1,
						unpriced: false,
						rateCard: cardOf(x),
					}),
				);
			},
		});

		await runCli([], r.deps);

		expect(priced).toHaveLength(1);
		expect(priced[0]).toMatchObject({ sessionId: "one" });
		expect(priced[0]?.tokens.output).toBe(9);
		expect(priced[0]).not.toHaveProperty("durationMs");
	});

	it("does not merge equal message ids that come from different sources", async () => {
		let priced: NormalizedUsageRow[] = [];
		const r = record({
			discover: async () => [TRANSCRIPT_1, HANDLE_A],
			read: async (handle) =>
				handle === TRANSCRIPT_1 ? [claudeRow("m1", "one", 4)] : [row("m1", 10)],
			price: async (rows) => {
				priced = rows;
				return rows.map(
					(x): PricedRow => ({
						...x,
						notionalCost: 1,
						unpriced: false,
						rateCard: cardOf(x),
					}),
				);
			},
		});

		await runCli([], r.deps);

		expect(priced.map((x) => x.source)).toEqual(["claude", "opencode"]);
	});
});

// The rates each model was priced with (myusage-gow.51): the pricing pass hands each row its
// model's rate card, and the data route lists the card of every model with a response in the
// window it answers, and no other.
describe("runCli: the rate cards on the data route (myusage-gow.51)", () => {
	const NOW = new Date(2026, 2, 15, 13);
	const response = (
		name: string,
		model: string,
		daysAgo: number,
		source = "opencode",
	): NormalizedUsageRow => ({
		...row(name, 10),
		model,
		source,
		timestamp: new Date(2026, 2, 15 - daysAgo, 12),
	});
	/** Each model's input rate is its length, so a card that belongs to another model shows. */
	const rateOf = (x: NormalizedUsageRow) => cardOf(x, x.model.length);
	const pricedByLength: CliDeps["priceAgain"] = async (rows) =>
		rows.map(
			(x): PricedRow => ({
				...x,
				notionalCost: 0.5,
				unpriced: false,
				rateCard: rateOf(x),
			}),
		);
	const reading = (rows: NormalizedUsageRow[]): Recorded =>
		record({
			now: () => NOW,
			discover: async () => [HANDLE_A],
			read: async () => rows,
			price: pricedByLength,
			priceAgain: pricedByLength,
		});
	const cardsOf = (r: Recorded, window: UsageWindow, source?: string) =>
		servedPayload(r, window, source ?? null)
			.rates.map((card) => card.model)
			.sort();

	it("lists a card for each model with a response in the window and for no other, window by window", async () => {
		const r = reading([
			response("t", "m-today", 0),
			response("w", "m-week", 5),
			response("o", "m-month", 20),
			// Only in the window just before the 30-day one: the tiles' comparison, not a model of this window.
			response("p", "m-previous", 40),
		]);
		expect(await runCli([], r.deps)).toBe(EXIT_OK);
		expect(cardsOf(r, "today")).toEqual(["m-today"]);
		expect(cardsOf(r, "7d")).toEqual(["m-today", "m-week"]);
		expect(cardsOf(r, "30d")).toEqual(["m-month", "m-today", "m-week"]);
		expect(cardsOf(r, "90d")).toEqual([
			"m-month",
			"m-previous",
			"m-today",
			"m-week",
		]);
	});

	it("lists a model's card once however many responses and days it has", async () => {
		const r = reading([
			response("a", "m-one", 0),
			response("b", "m-one", 0),
			response("c", "m-one", 3),
		]);
		expect(await runCli([], r.deps)).toBe(EXIT_OK);
		expect(cardsOf(r, "7d")).toEqual(["m-one"]);
	});

	it("serves each model's own rates, not another model's", async () => {
		const r = reading([
			response("a", "short", 0),
			response("b", "a-longer-id", 0),
		]);
		expect(await runCli([], r.deps)).toBe(EXIT_OK);
		const byModel = Object.fromEntries(
			servedPayload(r).rates.map((card) => [card.model, card.rates?.input]),
		);
		expect(byModel).toEqual({ short: 5, "a-longer-id": 11 });
	});

	it("lists only the models of the source it is filtered to", async () => {
		const r = reading([
			response("a", "m-open", 0, "opencode"),
			response("b", "m-claude", 0, "claude"),
		]);
		expect(await runCli([], r.deps)).toBe(EXIT_OK);
		expect(cardsOf(r, "30d", "claude")).toEqual(["m-claude"]);
		expect(cardsOf(r, "30d", "opencode")).toEqual(["m-open"]);
		expect(cardsOf(r, "30d")).toEqual(["m-claude", "m-open"]);
	});

	it("lists a card with no rates for a model nothing priced, so the page can say so", async () => {
		const r = record({
			now: () => NOW,
			discover: async () => [HANDLE_A],
			read: async () => [response("a", "m-unpriced", 0)],
			price: async (rows) =>
				rows.map(
					(x): PricedRow => ({
						...x,
						notionalCost: 0,
						unpriced: true,
						rateCard: { ...cardOf(x), rates: null, tableKey: null },
					}),
				),
		});
		expect(await runCli([], r.deps)).toBe(EXIT_OK);
		expect(servedPayload(r).rates).toEqual([
			{
				provider: "anthropic",
				model: "m-unpriced",
				rates: null,
				tableKey: null,
				listPrice: false,
				overridden: false,
			},
		]);
	});

	it("serves each model's tokens over its priced responses, and the source filter applies (myusage-gow.52)", async () => {
		const withTokens = (
			x: NormalizedUsageRow,
			input: number,
			output: number,
		): NormalizedUsageRow => ({
			...x,
			tokens: { ...x.tokens, input, output },
		});
		const r = record({
			now: () => NOW,
			discover: async () => [HANDLE_A],
			read: async () => [
				withTokens(response("a", "m", 0, "claude"), 10, 100),
				withTokens(response("b", "m", 1, "codex"), 20, 200),
				withTokens(response("c", "m", 2, "claude"), 4_000, 5_000),
			],
			// The third response has no rate for something it used: unpriced, so it counts for nothing.
			price: async (rows) =>
				rows.map(
					(x): PricedRow =>
						x.messageId === "c"
							? { ...x, notionalCost: 0, unpriced: true, rateCard: cardOf(x) }
							: {
									...x,
									notionalCost: 0.5,
									unpriced: false,
									rateCard: cardOf(x),
								},
				),
		});
		expect(await runCli([], r.deps)).toBe(EXIT_OK);
		const served = (source: string | null) =>
			servedPayload(r, "30d", source).pricedTokens.map((t) => [
				t.model,
				t.input,
				t.output,
			]);
		expect(served(null)).toEqual([["m", 30, 300]]);
		expect(served("codex")).toEqual([["m", 20, 200]]);
		expect(served("claude")).toEqual([["m", 10, 100]]);
	});

	it("serves the rates of a later look after it, not the first look's", async () => {
		let input = 3;
		const r = record({
			now: () => NOW,
			discover: async () => [HANDLE_A],
			read: async () => [response("a", "m-one", 0)],
			price: async (rows) =>
				rows.map(
					(x): PricedRow => ({
						...x,
						notionalCost: 0.5,
						unpriced: false,
						rateCard: cardOf(x, input),
					}),
				),
			priceAgain: async (rows) =>
				rows.map(
					(x): PricedRow => ({
						...x,
						notionalCost: 0.5,
						unpriced: false,
						rateCard: { ...cardOf(x, input), overridden: true },
					}),
				),
		});
		expect(await runCli([], r.deps)).toBe(EXIT_OK);
		const inputs = () =>
			servedPayload(r).rates.map((card) => [
				card.rates?.input,
				card.overridden,
			]);
		expect(inputs()).toEqual([[3, false]]);

		// The person edits price-overrides.json; the page's next poll looks again.
		input = 1;
		await r.served?.site.version();
		expect(inputs()).toEqual([[1, true]]);
	});
});

// Live refresh (myusage-gow.28): the page polls the version route; the server answers it with the
// newest usage timestamp per source after looking at the sources again, so by the time the version
// shows new usage the data route already holds it. Nothing is watched: sources are looked at
// again only when the page asks.
describe("runCli: the change check", () => {
	const NOW = new Date(2026, 2, 15, 13);
	const T1 = new Date(2026, 2, 15, 9);
	const T2 = new Date(2026, 2, 15, 11);
	const T3 = new Date(2026, 2, 15, 12);
	const atTime = (
		name: string,
		source: string,
		timestamp: Date,
	): NormalizedUsageRow => ({ ...row(name, 10), source, timestamp });
	const askVersion = async (r: Recorded): Promise<string> =>
		(await r.served?.site.version()) ?? "null";
	const readingOf = async (r: Recorded): Promise<UsageVersion> =>
		JSON.parse(await askVersion(r)) as UsageVersion;
	/** The newest response time per source, the part of the reading usage landing moves. */
	const versionOf = async (r: Recorded): Promise<Record<string, string>> =>
		(await readingOf(r)).newest;
	const responses = (r: Recorded) =>
		servedPayload(r).days.reduce((n, day) => n + day.responses, 0);
	const priceAll: CliDeps["priceAgain"] = async (rows) =>
		rows.map(
			(x): PricedRow => ({
				...x,
				notionalCost: 0.5,
				unpriced: false,
				rateCard: cardOf(x),
			}),
		);
	/** A promise a test settles by hand. */
	function deferred() {
		let release: () => void = () => {};
		const promise = new Promise<void>((resolve) => {
			release = resolve;
		});
		return { promise, release };
	}

	it("reports the newest response time of each source, from the scan", async () => {
		const r = record({
			now: () => NOW,
			discover: async () => [HANDLE_A],
			read: async () => [
				atTime("c1", "claude", T1),
				atTime("c2", "claude", T2),
				atTime("o1", "opencode", T1),
			],
		});
		expect(await runCli([], r.deps)).toBe(EXIT_OK);
		expect(await versionOf(r)).toEqual({
			claude: T2.toISOString(),
			opencode: T1.toISOString(),
		});
	});

	it("takes a look that reads nothing: no sources, no responses, and nothing said", async () => {
		let empty = false;
		const r = record({
			now: () => NOW,
			discover: async () => [HANDLE_A],
			read: async () => (empty ? [] : [atTime("c1", "claude", T1)]),
		});
		expect(await runCli([], r.deps)).toBe(EXIT_OK);
		expect(await versionOf(r)).toEqual({ claude: T1.toISOString() });
		expect(responses(r)).toBe(1);
		const quiet = r.stderr;
		empty = true;
		expect(await versionOf(r)).toEqual({});
		expect(responses(r)).toBe(0);
		expect(r.stderr).toBe(quiet);
	});

	it("looks at the sources again when asked, and the data route already holds what the version reports", async () => {
		const landed: NormalizedUsageRow[] = [atTime("c1", "claude", T1)];
		const gate: { current: ReturnType<typeof deferred> | undefined } = {
			current: undefined,
		};
		let pricingStarted = false;
		const r = record({
			now: () => NOW,
			discover: async () => [HANDLE_A],
			read: async () => [...landed],
			priceAgain: async (rows) => {
				pricingStarted = true;
				await gate.current?.promise;
				return priceAll(rows);
			},
		});
		expect(await runCli([], r.deps)).toBe(EXIT_OK);
		// The first look after startup finishes before anything new lands.
		expect(await versionOf(r)).toEqual({ claude: T1.toISOString() });
		expect(responses(r)).toBe(1);

		landed.push(atTime("c2", "claude", T3), atTime("x1", "codex", T2));
		gate.current = deferred();
		pricingStarted = false;
		let answered = false;
		const asking = versionOf(r).then((v) => {
			answered = true;
			return v;
		});
		// The second look has read the new usage and is waiting on pricing: nothing has moved yet,
		// neither the version nor the data.
		await vi.waitFor(() => expect(pricingStarted).toBe(true));
		expect(answered).toBe(false);
		expect(responses(r)).toBe(1);
		gate.current.release();
		expect(await asking).toEqual({
			claude: T3.toISOString(),
			codex: T2.toISOString(),
		});
		// The page refetches on seeing that: what it gets already holds the new usage.
		expect(responses(r)).toBe(3);
		expect(servedPayload(r).sources).toEqual(["claude", "codex"]);
	});

	// The data route carries the reading of the snapshot it was built from (myusage-gow.63), so the
	// page takes its baseline from the payload it shows and needs no version request to open.
	describe("the reading the data route carries", () => {
		it("is the reading of the snapshot the answer was built from: the newest time per source, and the skipped and total counts", async () => {
			const r = record({
				now: () => NOW,
				discover: async () => [HANDLE_A, HANDLE_B],
				read: async (handle) => {
					if (handle === HANDLE_B) throw new Error("locked");
					return [
						atTime("c1", "claude", T1),
						atTime("c2", "claude", T2),
						atTime("o1", "opencode", T1),
					];
				},
			});
			expect(await runCli([], r.deps)).toBe(EXIT_OK);
			expect(servedPayload(r).reading).toEqual({
				newest: { claude: T2.toISOString(), opencode: T1.toISOString() },
				skipped: 1,
				total: 2,
			});
			// Whatever window or source is asked for: the reading is of the look, not of the window.
			expect(servedPayload(r, "7d", "claude").reading).toEqual(
				servedPayload(r).reading,
			);
			expect(servedPayload(r, "today", null).reading).toEqual(
				await readingOf(r),
			);
		});

		it("is empty when the look read nothing", async () => {
			const r = record({
				now: () => NOW,
				discover: async () => [],
				read: async () => [],
			});
			expect(await runCli([], r.deps)).toBe(EXIT_OK);
			expect(servedPayload(r).reading).toEqual({
				newest: {},
				skipped: 0,
				total: 0,
			});
		});

		it("changes only in the answer after a look finishes, and starting a look moves nothing", async () => {
			const landed: NormalizedUsageRow[] = [atTime("c1", "claude", T1)];
			const gate: { current: ReturnType<typeof deferred> | undefined } = {
				current: undefined,
			};
			let pricingStarted = false;
			const r = record({
				now: () => NOW,
				discover: async () => [HANDLE_A],
				read: async () => [...landed],
				priceAgain: async (rows) => {
					pricingStarted = true;
					await gate.current?.promise;
					return priceAll(rows);
				},
			});
			expect(await runCli([], r.deps)).toBe(EXIT_OK);
			const first = servedPayload(r).reading;
			expect(first.newest).toEqual({ claude: T1.toISOString() });

			landed.push(atTime("c2", "claude", T3));
			gate.current = deferred();
			const looking = askVersion(r);
			await vi.waitFor(() => expect(pricingStarted).toBe(true));
			// The look has read the new usage but not finished: a data request in between still
			// answers from the old snapshot, rows and reading together.
			const between = servedPayload(r);
			expect(between.reading).toEqual(first);
			expect(responses(r)).toBe(1);
			gate.current.release();
			await looking;

			const second = servedPayload(r);
			expect(second.reading.newest).toEqual({ claude: T3.toISOString() });
			expect(versionChanged(first, second.reading)).toBe(true);
			expect(responses(r)).toBe(2);
			// And the version route agrees with the payload the page now holds.
			expect(await readingOf(r)).toEqual(second.reading);
		});
	});

	// The columns the sections read are built from the rows by each look (myusage-gow.29), so a
	// request never builds them and every look shows exactly the rows it scanned. The guard against
	// reusing a table across looks: a response that changed in any way a request can show, with the
	// same count, times, tokens and cost, is on the page after the next look.
	describe("a look that finds a response changed without its count, time, tokens or cost moving", () => {
		const landed = (): NormalizedUsageRow[] => [
			atTime("c1", "claude", T1),
			atTime("c2", "claude", T2),
		];
		const unpricedTokens = (r: Recorded) =>
			servedPayload(r).days.reduce(
				(sum, day) =>
					sum +
					Object.values(day.byModel).reduce(
						(n, series) => n + series.unpricedTokens,
						0,
					),
				0,
			);
		const timed = (r: Recorded) =>
			servedPayload(r).latency.sources.map((s) => s.timed);
		const toolsCalled = (r: Recorded) =>
			servedPayload(r).efficiency.toolCalls.map((t) => [t.tool, t.calls]);

		it.each([
			[
				"a tool call added",
				(x: NormalizedUsageRow) => ({
					...x,
					toolsReported: true as const,
					toolCalls: ["Skill"],
				}),
				toolsCalled,
				[],
				[["Skill", 2]],
			],
			[
				"a duration added",
				(x: NormalizedUsageRow) => ({ ...x, durationMs: 1_500 }),
				timed,
				[0],
				[2],
			],
			[
				"the model changed",
				(x: NormalizedUsageRow) => ({ ...x, model: "claude-opus-4-5" }),
				servedModels,
				["claude-sonnet-4-5"],
				["claude-opus-4-5"],
			],
		] as const)(
			"shows %s on the next request",
			async (_, change, observe, before, after) => {
				let rows = landed();
				const r = record({
					now: () => NOW,
					discover: async () => [HANDLE_A],
					read: async () => rows,
					price: priceAll,
					priceAgain: priceAll,
				});
				expect(await runCli([], r.deps)).toBe(EXIT_OK);
				expect(observe(r)).toEqual(before);
				rows = landed().map(change);
				expect(await versionOf(r)).toEqual({ claude: T2.toISOString() });
				expect(responses(r)).toBe(2);
				expect(observe(r)).toEqual(after);
			},
		);

		it("shows a response that went from unpriced to priced by an override, at the same cost", async () => {
			let unpriced = true;
			const price: CliDeps["priceAgain"] = async (rows) =>
				rows.map(
					(x): PricedRow => ({
						...x,
						notionalCost: 0,
						unpriced,
						rateCard: cardOf(x),
					}),
				);
			const r = record({
				now: () => NOW,
				discover: async () => [HANDLE_A],
				read: async () => landed(),
				price,
				priceAgain: price,
			});
			expect(await runCli([], r.deps)).toBe(EXIT_OK);
			expect(unpricedTokens(r)).toBe(20);
			unpriced = false;
			await versionOf(r);
			expect(responses(r)).toBe(2);
			expect(unpricedTokens(r)).toBe(0);
		});

		it("is served whole to a request made while the look is under way, and in full to the next", async () => {
			let rows = landed();
			const gate = deferred();
			let pricing = false;
			const r = record({
				now: () => NOW,
				discover: async () => [HANDLE_A],
				read: async () => [...rows],
				price: priceAll,
				priceAgain: async (read) => {
					pricing = true;
					await gate.promise;
					return priceAll(read);
				},
			});
			expect(await runCli([], r.deps)).toBe(EXIT_OK);
			rows = [
				...landed().map((x) => ({ ...x, model: "claude-opus-4-5" })),
				atTime("x1", "codex", T3),
			];
			const asking = versionOf(r);
			await vi.waitFor(() => expect(pricing).toBe(true));
			// The look has read the new usage; the page still has the look before, whole.
			expect(servedPayload(r).sources).toEqual(["claude"]);
			expect(servedModels(r)).toEqual(["claude-sonnet-4-5"]);
			expect(responses(r)).toBe(2);
			gate.release();
			await asking;
			expect(servedPayload(r).sources).toEqual(["claude", "codex"]);
			expect(servedModels(r).sort()).toEqual([
				"claude-opus-4-5",
				"claude-sonnet-4-5",
			]);
			expect(responses(r)).toBe(3);
		});
	});

	it("does not look at the sources until the page asks: nothing is watched or polled by the server", async () => {
		// Fake timers before the run, so any timer the server side sets up is one the test controls.
		vi.useFakeTimers();
		try {
			let reads = 0;
			const r = record({
				now: () => NOW,
				discover: async () => [HANDLE_A],
				read: async () => {
					reads++;
					return [atTime("c1", "claude", T1)];
				},
			});
			expect(await runCli([], r.deps)).toBe(EXIT_OK);
			const scanned = reads;
			expect(scanned).toBeGreaterThan(0);
			await vi.advanceTimersByTimeAsync(6 * 60 * 60 * 1000);
			servedPayload(r);
			servedPayload(r, "7d");
			servedPayload(r, "30d", "claude");
			await vi.advanceTimersByTimeAsync(60 * 60 * 1000);
			expect(reads).toBe(scanned);
		} finally {
			vi.useRealTimers();
		}
	});

	it("runs one rescan for a burst of checks, not one each, and another for the next burst", async () => {
		let reads = 0;
		let gate: ReturnType<typeof deferred> | undefined;
		const r = record({
			now: () => NOW,
			discover: async () => [HANDLE_A],
			read: async () => {
				reads++;
				await gate?.promise;
				return [atTime("c1", "claude", T1)];
			},
		});
		expect(await runCli([], r.deps)).toBe(EXIT_OK);
		const scanned = reads;
		gate = deferred();
		const burst = [askVersion(r), askVersion(r), askVersion(r)];
		await vi.waitFor(() => expect(reads).toBe(scanned + 1));
		gate.release();
		await Promise.all(burst);
		expect(reads).toBe(scanned + 1);
		await askVersion(r);
		expect(reads).toBe(scanned + 2);
	});

	it("prices a later look with priceAgain, never price again, and says nothing about what it reads", async () => {
		const r = record({
			now: () => NOW,
			discover: async () => [HANDLE_A],
			read: async (_handle, options) => {
				// Where a source's note goes: stderr on the first look, nowhere on a later one.
				(options?.warn ?? ((m: string) => r.deps.stderr(m)))("a skipped row");
				return [atTime("c1", "claude", T1)];
			},
		});
		expect(await runCli(["--refresh-prices"], r.deps)).toBe(EXIT_OK);
		expect(r.stderr).toBe("a skipped row");
		await versionOf(r);
		await versionOf(r);
		expect(r.calls.filter((c) => c.startsWith("price "))).toEqual(["price 1"]);
		expect(r.calls.filter((c) => c.startsWith("priceAgain"))).toEqual([
			"priceAgain 1",
			"priceAgain 1",
		]);
		expect(r.stderr).toBe("a skipped row");
	});

	it("keeps the last good answer when every usage file fails to read later, and says so once", async () => {
		let fail = false;
		let failedReads = 0;
		const r = record({
			now: () => NOW,
			discover: async () => [HANDLE_A],
			read: async () => {
				if (fail) {
					failedReads++;
					throw new Error("database is locked");
				}
				return [atTime("c1", "claude", T1)];
			},
		});
		expect(await runCli([], r.deps)).toBe(EXIT_OK);
		const quiet = r.stderr;
		fail = true;
		expect(await versionOf(r)).toEqual({ claude: T1.toISOString() });
		expect(failedReads).toBe(1);
		expect(responses(r)).toBe(1);
		const told = r.stderr.slice(quiet.length);
		expect(told).toBe(
			"my-usage: couldn't look at your usage again (every discovered usage file failed to read: database is locked) - still showing what was read before.\n",
		);
		// The same reason on the next minute is not said again.
		expect(await versionOf(r)).toEqual({ claude: T1.toISOString() });
		expect(failedReads).toBe(2);
		expect(r.stderr.slice(quiet.length)).toBe(told);
		// Once a look works the reason is forgotten, so it is said again if it comes back.
		fail = false;
		expect(await versionOf(r)).toEqual({ claude: T1.toISOString() });
		fail = true;
		await versionOf(r);
		expect(r.stderr.slice(quiet.length)).toBe(told + told);
	});

	it("says each different reason as it comes", async () => {
		let reason = "database is locked";
		let looks = 0;
		const r = record({
			now: () => NOW,
			discover: async () => [HANDLE_A],
			read: async () => {
				looks++;
				// The scan at startup works; every look after it fails.
				if (looks > 1) throw new Error(reason);
				return [atTime("c1", "claude", T1)];
			},
		});
		expect(await runCli([], r.deps)).toBe(EXIT_OK);
		await versionOf(r);
		reason = "disk I/O error";
		await versionOf(r);
		expect(r.stderr).toContain("database is locked");
		expect(r.stderr).toContain("disk I/O error");
	});

	it("keeps the last good answer when discovery fails later", async () => {
		let fail = false;
		const r = record({
			now: () => NOW,
			discover: async () => {
				if (fail) throw new Error("no permission to list sources");
				return [HANDLE_A];
			},
			read: async () => [atTime("c1", "claude", T1)],
		});
		expect(await runCli([], r.deps)).toBe(EXIT_OK);
		fail = true;
		expect(await versionOf(r)).toEqual({ claude: T1.toISOString() });
		expect(responses(r)).toBe(1);
		expect(r.stderr).toContain("no permission to list sources");
	});

	it("takes a rescan where only some databases failed, counts the skipped ones on the page, and says why once", async () => {
		let broken = false;
		const r = record({
			now: () => NOW,
			discover: async () => [HANDLE_A, HANDLE_B],
			read: async (handle) => {
				if (handle === HANDLE_B && broken)
					throw new Error("database is locked");
				return [atTime(handle === HANDLE_A ? "a1" : "b1", "claude", T1)];
			},
		});
		expect(await runCli([], r.deps)).toBe(EXIT_OK);
		expect(servedPayload(r).skipped).toEqual({ skipped: 0, total: 2 });
		expect(responses(r)).toBe(2);
		const quiet = r.stderr;
		broken = true;
		expect(await versionOf(r)).toEqual({ claude: T1.toISOString() });
		expect(servedPayload(r).skipped).toEqual({ skipped: 1, total: 2 });
		expect(responses(r)).toBe(1);
		const told = r.stderr.slice(quiet.length);
		expect(told).toContain("database is locked");
		expect(told).toContain(HANDLE_B.path);
		// The same database failing the same way on the next minute is not said again.
		await versionOf(r);
		expect(r.stderr.slice(quiet.length)).toBe(told);
		// It reads again, and if it fails again that is news.
		broken = false;
		await versionOf(r);
		expect(servedPayload(r).skipped).toEqual({ skipped: 0, total: 2 });
		broken = true;
		await versionOf(r);
		expect(r.stderr.slice(quiet.length)).toBe(told + told);
	});

	it("does not repeat a database the startup scan already named", async () => {
		const r = record({
			now: () => NOW,
			discover: async () => [HANDLE_A, HANDLE_B],
			read: async (handle) => {
				if (handle === HANDLE_B) throw new Error("database is locked");
				return [atTime("a1", "claude", T1)];
			},
		});
		expect(await runCli([], r.deps)).toBe(EXIT_OK);
		const told = r.stderr;
		expect(told).toContain(HANDLE_B.path);
		await versionOf(r);
		await versionOf(r);
		expect(r.stderr).toBe(told);
	});

	it("names a database that failed along with all the others once the others read again", async () => {
		let mode: "ok" | "all" | "partial" = "ok";
		const r = record({
			now: () => NOW,
			discover: async () => [HANDLE_A, HANDLE_B],
			read: async (handle) => {
				if (mode === "all" || (mode === "partial" && handle === HANDLE_B))
					throw new Error("database is locked");
				return [atTime(handle === HANDLE_A ? "a1" : "b1", "claude", T1)];
			},
		});
		expect(await runCli([], r.deps)).toBe(EXIT_OK);
		mode = "all";
		await versionOf(r);
		expect(r.stderr).not.toContain(HANDLE_B.path);
		mode = "partial";
		await versionOf(r);
		expect(servedPayload(r).skipped).toEqual({ skipped: 1, total: 2 });
		expect(r.stderr).toContain(HANDLE_B.path);
		const told = r.stderr;
		await versionOf(r);
		expect(r.stderr).toBe(told);
	});

	// The page refetches only when two readings differ (versionChanged), so what a database's
	// failing or recovering has to do is move the reading, whatever it does to the newest times
	// (myusage-8z8): with a newer database A and an older one B, B going and coming back moves none.
	describe("a database that fails or recovers", () => {
		const twoDatabases = () => {
			let locked: boolean;
			const r = record({
				now: () => NOW,
				discover: async () => [HANDLE_A, HANDLE_B],
				read: async (handle) => {
					if (handle === HANDLE_B && locked)
						throw new Error("database is locked");
					return handle === HANDLE_A
						? [atTime("a1", "claude", T2)]
						: [atTime("b1", "claude", T1)];
				},
			});
			return {
				r,
				lock: (value: boolean) => {
					locked = value;
				},
			};
		};

		it("moves the reading the page holds when the older database reads again after failing at startup", async () => {
			const { r, lock } = twoDatabases();
			lock(true);
			expect(await runCli([], r.deps)).toBe(EXIT_OK);
			expect(servedPayload(r).skipped).toEqual({ skipped: 1, total: 2 });
			// What a page opened now holds: the note, one of two databases skipped.
			const held = JSON.parse(
				(await r.served?.site.version()) ?? "null",
			) as UsageVersion;
			expect(held.newest).toEqual({ claude: T2.toISOString() });
			lock(false);
			const after = await readingOf(r);
			expect(servedPayload(r).skipped).toEqual({ skipped: 0, total: 2 });
			expect(after.newest).toEqual(held.newest);
			expect(versionChanged(held, after)).toBe(true);
		});

		it("moves the reading the page holds when the older database starts failing after a clean start", async () => {
			const { r, lock } = twoDatabases();
			lock(false);
			expect(await runCli([], r.deps)).toBe(EXIT_OK);
			const held = await readingOf(r);
			expect(servedPayload(r).skipped).toEqual({ skipped: 0, total: 2 });
			lock(true);
			const after = await readingOf(r);
			expect(servedPayload(r).skipped).toEqual({ skipped: 1, total: 2 });
			expect(after.newest).toEqual(held.newest);
			expect(versionChanged(held, after)).toBe(true);
		});

		it("leaves the reading alone while nothing about the databases changed, so a quiet minute refetches nothing", async () => {
			const { r, lock } = twoDatabases();
			lock(true);
			expect(await runCli([], r.deps)).toBe(EXIT_OK);
			const held = await readingOf(r);
			expect(versionChanged(held, await readingOf(r))).toBe(false);
		});

		it("leaves the reading alone while every database fails: the last good answer, counts included, stays", async () => {
			let mode: "ok" | "all" = "ok";
			const r = record({
				now: () => NOW,
				discover: async () => [HANDLE_A, HANDLE_B],
				read: async () => {
					if (mode === "all") throw new Error("database is locked");
					return [atTime("a1", "claude", T2)];
				},
			});
			expect(await runCli([], r.deps)).toBe(EXIT_OK);
			const held = await readingOf(r);
			mode = "all";
			const after = await readingOf(r);
			expect(versionChanged(held, after)).toBe(false);
			expect(servedPayload(r).skipped).toEqual({ skipped: 0, total: 2 });
		});
	});

	// A rescan that finds no database at all is not a failure and is not said on stderr (the hint
	// is the first look's): it takes the empty answer, like a database that reads nothing. The page
	// is emptied - no sources, no responses, no skipped note - and the reading moves so it refetches;
	// when a database is found again, usage comes back.
	it("takes a rescan that finds no database at all as an empty page, quietly, and recovers when one is found again", async () => {
		let found = true;
		const r = record({
			now: () => NOW,
			discover: async () => (found ? [HANDLE_A, HANDLE_B] : []),
			read: async (handle) => [
				atTime(handle === HANDLE_A ? "a1" : "b1", "claude", T1),
			],
		});
		expect(await runCli([], r.deps)).toBe(EXIT_OK);
		const held = await readingOf(r);
		expect(held).toEqual({
			newest: { claude: T1.toISOString() },
			skipped: 0,
			total: 2,
		});
		const quiet = r.stderr;
		found = false;
		const empty = await readingOf(r);
		expect(empty).toEqual({ newest: {}, skipped: 0, total: 0 });
		expect(versionChanged(held, empty)).toBe(true);
		expect(responses(r)).toBe(0);
		expect(servedPayload(r).sources).toEqual([]);
		expect(servedPayload(r).skipped).toEqual({ skipped: 0, total: 0 });
		expect(r.stderr).toBe(quiet);
		found = true;
		expect(await readingOf(r)).toEqual(held);
		expect(responses(r)).toBe(2);
		expect(r.stderr).toBe(quiet);
	});
});

// One day's individual responses (myusage-gow.32): the day route answers from the rows of the
// latest look, the same ones the data route holds.
describe("runCli: one day's responses", () => {
	const NOW = new Date(2026, 2, 15, 13);
	const T1 = new Date(2026, 2, 15, 9, 0, 1);
	const T2 = new Date(2026, 2, 15, 11, 30, 2);
	const T3 = new Date(2026, 2, 15, 12, 45, 3);
	const THE_DAY = "2026-03-15";
	const atTime = (
		name: string,
		source: string,
		timestamp: Date,
	): NormalizedUsageRow => ({ ...row(name, 10), source, timestamp });
	const askDay = async (
		r: Recorded,
		query = `day=${THE_DAY}`,
	): Promise<DayResponses> => {
		const answer = await reply(
			"GET",
			`${DAY_PATH}?${query}`,
			"127.0.0.1:1",
			r.served?.site as Site,
		);
		expect(answer.status).toBe(200);
		return JSON.parse(answer.body.toString()) as DayResponses;
	};

	it("lists the day's three responses newest first, and their costs add up to the data route's total for that day", async () => {
		// Three responses on the day with their own token counts, priced from them so each has its
		// own cost; another source's row on the day and a row on the day before are not part of it.
		const sized = (name: string, source: string, at: Date, input: number) => ({
			...atTime(name, source, at),
			tokens: { ...row(name, input).tokens, output: input * 2 },
		});
		const r = record({
			now: () => NOW,
			discover: async () => [HANDLE_A],
			read: async () => [
				sized("c1", "claude", T1, 7),
				sized("c2", "claude", T3, 2_500),
				sized("o1", "opencode", T2, 130),
				{
					...sized("old", "claude", T1, 99),
					timestamp: new Date(2026, 2, 14, 12),
				},
			],
			price: async (rows) =>
				rows.map(
					(x): PricedRow => ({
						...x,
						notionalCost: x.tokens.input / 1_000,
						unpriced: false,
						rateCard: cardOf(x),
					}),
				),
		});
		expect(await runCli([], r.deps)).toBe(EXIT_OK);
		const answer = await askDay(r);
		expect(answer.day).toBe(THE_DAY);
		expect(answer.total).toBe(3);
		expect(answer.responses.map((x) => x.time)).toEqual([
			T3.toISOString(),
			T2.toISOString(),
			T1.toISOString(),
		]);
		expect(answer.responses.map((x) => [x.input, x.output])).toEqual([
			[2_500, 5_000],
			[130, 260],
			[7, 14],
		]);
		const costs = answer.responses.map((x) => x.cost as number);
		expect(costs).toEqual([2.5, 0.13, 0.007]);
		const data = await reply(
			"GET",
			`${DATA_PATH}?window=30d`,
			"127.0.0.1:1",
			r.served?.site as Site,
		);
		const bucket = (JSON.parse(data.body.toString()) as UsagePayload).days.find(
			(d) => d.day === THE_DAY,
		);
		expect(bucket?.responses).toBe(3);
		expect(costs.reduce((sum, cost) => sum + cost, 0)).toBeCloseTo(
			bucket?.notionalCost as number,
			10,
		);
	});

	it("follows the source filter", async () => {
		const r = record({
			now: () => NOW,
			discover: async () => [HANDLE_A],
			read: async () => [
				atTime("c1", "claude", T1),
				atTime("o1", "opencode", T2),
			],
		});
		expect(await runCli([], r.deps)).toBe(EXIT_OK);
		const answer = await askDay(r, `day=${THE_DAY}&source=opencode`);
		expect(answer.responses.map((x) => x.source)).toEqual(["opencode"]);
		expect(answer.total).toBe(1);
	});

	it("includes a response a live-refresh look finds on that day", async () => {
		const landed: NormalizedUsageRow[] = [atTime("c1", "claude", T1)];
		const r = record({
			now: () => NOW,
			discover: async () => [HANDLE_A],
			read: async () => [...landed],
		});
		expect(await runCli([], r.deps)).toBe(EXIT_OK);
		expect((await askDay(r)).total).toBe(1);

		landed.push(atTime("c2", "claude", T3));
		// The look is the version route's: it reads the sources again before it answers.
		await r.served?.site.version();
		const after = await askDay(r);
		expect(after.total).toBe(2);
		expect(after.responses.map((x) => x.time)).toEqual([
			T3.toISOString(),
			T1.toISOString(),
		]);
	});

	it("says no rate for a response the price table does not cover, and keeps its tools and time", async () => {
		const r = record({
			now: () => NOW,
			discover: async () => [HANDLE_A],
			read: async () => [
				{
					...atTime("c1", "claude", T1),
					toolsReported: true,
					toolCalls: ["Read", "Edit"],
					durationMs: 1_500,
				},
			],
			price: async (rows) =>
				rows.map(
					(x): PricedRow => ({
						...x,
						notionalCost: 0,
						unpriced: true,
						rateCard: cardOf(x),
					}),
				),
		});
		expect(await runCli([], r.deps)).toBe(EXIT_OK);
		const [only] = (await askDay(r)).responses;
		expect(only).toMatchObject({ cost: null, tools: 2, responseMs: 1_500 });
	});
});

// The first scan of a large tree can take minutes, so it says so once on stderr (myusage-gow.90);
// stdout stays exactly what a script reading the Serving line expects.
describe("runCli: a line while a large first scan runs (myusage-gow.90)", () => {
	const handlesOf = (n: number): SourceHandle[] =>
		Array.from({ length: n }, (_, i) => ({
			source: "claude",
			path: `/t/${i}.jsonl`,
		}));
	const turns = async (n = 5) => {
		for (let i = 0; i < n; i++) await new Promise((r) => setImmediate(r));
	};

	it("says how many files it is reading before any read has finished, on stderr", async () => {
		const handles = handlesOf(501);
		let open: () => void = () => {};
		const gate = new Promise<void>((resolve) => {
			open = resolve;
		});
		let readsStarted = 0;
		let stderrAtFirstRead: string | undefined;
		const r = record({
			discover: async () => handles,
			read: async (handle) => {
				readsStarted++;
				stderrAtFirstRead ??= r.stderr;
				await gate;
				return [{ ...row(handle.path, 1), source: "claude" }];
			},
		});

		const running = runCli([], r.deps);
		await turns();

		// The reads have begun and none can finish: the line was written after discovery, before they ended.
		expect(readsStarted).toBeGreaterThan(0);
		expect(stderrAtFirstRead).toBe("my-usage: reading 501 usage files...\n");
		expect(r.stderr).toBe("my-usage: reading 501 usage files...\n");
		expect(r.stdout).toBe("");

		open();
		expect(await running).toBe(EXIT_OK);
		expect(r.stderr).toBe("my-usage: reading 501 usage files...\n");
	});

	it("writes the count with thousands separators whatever the locale", async () => {
		const r = record({ discover: async () => handlesOf(12_345) });
		const originalLocale = Number.prototype.toLocaleString;
		// A locale that groups with dots would show here if the count followed the process's.
		Number.prototype.toLocaleString = function (
			this: number,
			locales?: Intl.LocalesArgument,
			options?: Intl.NumberFormatOptions,
		) {
			return originalLocale.call(this, locales ?? "de-DE", options);
		};
		try {
			await runCli([], r.deps);
		} finally {
			Number.prototype.toLocaleString = originalLocale;
		}
		expect(r.stderr).toBe("my-usage: reading 12,345 usage files...\n");
	});

	it("says nothing extra at 500 files", async () => {
		const edge = record({
			discover: async () => handlesOf(500),
			read: async (handle) => [{ ...row(handle.path, 1), source: "claude" }],
		});

		expect(await runCli([], edge.deps)).toBe(EXIT_OK);

		expect(edge.stderr).toBe("");
		expect(edge.stdout).toBe(
			"my-usage: 500 responses in the last 30 days (500 scanned in total)\n" +
				`Serving at ${SERVER_URL} - press Ctrl+C to stop.\n`,
		);
	});

	it("keeps stdout as it was above the threshold, so a script reading the Serving line still works", async () => {
		const r = record({
			discover: async () => handlesOf(501),
			read: async (handle) => [{ ...row(handle.path, 1), source: "claude" }],
		});

		await runCli([], r.deps);

		expect(r.stdout).toBe(
			"my-usage: 501 responses in the last 30 days (501 scanned in total)\n" +
				`Serving at ${SERVER_URL} - press Ctrl+C to stop.\n`,
		);
	});

	it("prints no such line for a look started by the version route, even above 500 files", async () => {
		let found = handlesOf(2);
		let discovers = 0;
		const readPaths = new Set<string>();
		const r = record({
			discover: async () => {
				discovers++;
				return found;
			},
			read: async (handle) => {
				readPaths.add(handle.path);
				return [{ ...row(handle.path, 1), source: "claude" }];
			},
		});
		expect(await runCli([], r.deps)).toBe(EXIT_OK);
		expect(r.stderr).toBe("");
		expect(discovers).toBe(1);

		found = handlesOf(700);
		await r.served?.site.version();

		// The later look really saw all 700 files, and still said nothing.
		expect(discovers).toBe(2);
		expect(readPaths.size).toBe(700);
		expect(r.stderr).toBe("");
	});

	it("says it once in a run: a later look after a large first one adds nothing", async () => {
		let discovers = 0;
		const readPaths = new Set<string>();
		const r = record({
			discover: async () => {
				discovers++;
				return handlesOf(discovers === 1 ? 501 : 700);
			},
			read: async (handle) => {
				readPaths.add(handle.path);
				return [{ ...row(handle.path, 1), source: "claude" }];
			},
		});
		expect(await runCli([], r.deps)).toBe(EXIT_OK);
		expect(r.stderr).toBe("my-usage: reading 501 usage files...\n");
		await r.served?.site.version();
		await r.served?.site.version();

		expect(discovers).toBe(3);
		expect(readPaths.size).toBe(700);
		expect(r.stderr).toBe("my-usage: reading 501 usage files...\n");
	});
});

describe("runCli: a look re-reads only the files that changed (myusage-gow.62)", () => {
	const NOW = new Date(2026, 2, 15, 13);
	const T1 = new Date(2026, 2, 15, 9);
	const T2 = new Date(2026, 2, 15, 11);
	const T3 = new Date(2026, 2, 15, 12);
	const THE_DAY = "2026-03-15";

	interface FakeFile {
		source: string;
		size: number;
		mtimeMs: number;
		rows: NormalizedUsageRow[];
		/** The error `read` throws, when set. */
		readFailure?: string;
		/** The error `stat` throws, when set. */
		statFailure?: string;
	}

	/** A response whose `input` tokens are its identity in what the pages show. */
	const response = (
		id: number,
		at: Date,
		over: Partial<NormalizedUsageRow> = {},
	): NormalizedUsageRow => ({
		...row(`m${id}`, id),
		source: "claude",
		timestamp: at,
		...over,
	});

	/** A disk of session files, and the deps that look at it. */
	function disk() {
		const files = new Map<string, FakeFile>();
		const reads: string[] = [];
		const put = (path: string, file: Partial<FakeFile> = {}): FakeFile => {
			const made: FakeFile = {
				source: "claude",
				size: 100,
				mtimeMs: 1_000,
				rows: [],
				...file,
			};
			files.set(path, made);
			return made;
		};
		const deps: Partial<CliDeps> = {
			now: () => NOW,
			discover: async () =>
				[...files].map(([path, file]) => ({ source: file.source, path })),
			stat: async (handle) => {
				const file = files.get(handle.path);
				if (file?.statFailure !== undefined) throw new Error(file.statFailure);
				return { size: file?.size ?? 0, mtimeMs: file?.mtimeMs ?? 0 };
			},
			read: async (handle) => {
				reads.push(handle.path);
				const file = files.get(handle.path);
				if (file?.readFailure !== undefined) throw new Error(file.readFailure);
				return file?.rows ?? [];
			},
		};
		/** The paths read since the last call. */
		const readSince = (): string[] => reads.splice(0).sort();
		return { files, put, deps, readSince };
	}

	const reading = async (r: Recorded): Promise<UsageVersion> =>
		JSON.parse((await r.served?.site.version()) ?? "null") as UsageVersion;
	/** The `input` of each response the page holds for the day, sorted: which responses are there. */
	const held = (r: Recorded): number[] =>
		(
			JSON.parse(r.served?.site.day(THE_DAY, null) ?? "null") as DayResponses
		).responses
			.map((x) => x.input)
			.sort((a, b) => a - b);
	const counted = (r: Recorded): number =>
		servedPayload(r).days.reduce((n, day) => n + day.responses, 0);

	it("reads only the file that grew, keeps the unchanged file's rows, drops the vanished file's, and moves the version", async () => {
		const d = disk();
		d.put("/p/unchanged.jsonl", { rows: [response(1, T1)] });
		const grows = d.put("/p/grows.jsonl", { rows: [response(2, T2)] });
		d.put("/p/gone.jsonl", { rows: [response(4, T1)] });
		const r = record(d.deps);
		expect(await runCli([], r.deps)).toBe(EXIT_OK);
		expect(held(r)).toEqual([1, 2, 4]);
		expect(d.readSince()).toEqual([
			"/p/gone.jsonl",
			"/p/grows.jsonl",
			"/p/unchanged.jsonl",
		]);
		const before = await reading(r);
		expect(before.newest).toEqual({ claude: T2.toISOString() });
		d.readSince();

		grows.size = 250;
		grows.rows = [response(2, T2), response(8, T3)];
		d.files.delete("/p/gone.jsonl");
		const after = await reading(r);

		expect(d.readSince()).toEqual(["/p/grows.jsonl"]);
		expect(held(r)).toEqual([1, 2, 8]);
		expect(counted(r)).toBe(3);
		expect(after.newest).toEqual({ claude: T3.toISOString() });
		expect(after).toMatchObject({ skipped: 0, total: 2 });

		// The gone file comes back with the very size and time it had: it is new again, so it is
		// read, and its rows return.
		d.put("/p/gone.jsonl", { rows: [response(4, T1)] });
		const back = await reading(r);
		expect(d.readSince()).toEqual(["/p/gone.jsonl"]);
		expect(held(r)).toEqual([1, 2, 4, 8]);
		expect(back).toMatchObject({ skipped: 0, total: 3 });
	});

	it("reads nothing at a look where no file changed, and shows the same rows", async () => {
		const d = disk();
		d.put("/p/a.jsonl", { rows: [response(1, T1)] });
		d.put("/p/b.jsonl", { rows: [response(2, T2)] });
		d.put("/p/c.jsonl", {
			source: "codex",
			rows: [response(4, T1, { source: "codex" })],
		});
		const r = record(d.deps);
		expect(await runCli([], r.deps)).toBe(EXIT_OK);
		expect(d.readSince()).toEqual(["/p/a.jsonl", "/p/b.jsonl", "/p/c.jsonl"]);
		const first = await reading(r);
		expect(await reading(r)).toEqual(first);
		expect(await reading(r)).toEqual(first);
		expect(d.readSince()).toEqual([]);
		expect(held(r)).toEqual([1, 2, 4]);
		expect(r.stderr).toBe("");
	});

	it("reads a file that is new at the second look, and only that one", async () => {
		const d = disk();
		d.put("/p/a.jsonl", { rows: [response(1, T1)] });
		const r = record(d.deps);
		expect(await runCli([], r.deps)).toBe(EXIT_OK);
		d.readSince();
		d.put("/p/new.jsonl", { rows: [response(2, T3)] });
		const after = await reading(r);
		expect(d.readSince()).toEqual(["/p/new.jsonl"]);
		expect(held(r)).toEqual([1, 2]);
		expect(after).toMatchObject({ skipped: 0, total: 2 });
		expect(after.newest).toEqual({ claude: T3.toISOString() });
	});

	it("reads a file again when only its modification time moved, the size the same", async () => {
		const d = disk();
		const file = d.put("/p/a.jsonl", { rows: [response(1, T1)] });
		d.put("/p/b.jsonl", { rows: [response(2, T1)] });
		const r = record(d.deps);
		expect(await runCli([], r.deps)).toBe(EXIT_OK);
		d.readSince();
		file.mtimeMs += 5_000;
		file.rows = [response(1, T1), response(16, T2)];
		await reading(r);
		expect(d.readSince()).toEqual(["/p/a.jsonl"]);
		expect(held(r)).toEqual([1, 2, 16]);
	});

	it("reads a file again when the size moved and the modification time did not", async () => {
		const d = disk();
		const file = d.put("/p/a.jsonl", { rows: [response(1, T1)] });
		const r = record(d.deps);
		expect(await runCli([], r.deps)).toBe(EXIT_OK);
		d.readSince();
		file.size += 1;
		file.rows = [response(1, T1), response(16, T2)];
		await reading(r);
		expect(d.readSince()).toEqual(["/p/a.jsonl"]);
		expect(held(r)).toEqual([1, 16]);
	});

	describe("a file whose read failed", () => {
		it("is read again at the next look though its size and time are the same, and leaves the skipped count when it reads", async () => {
			const d = disk();
			d.put("/p/ok.jsonl", { rows: [response(1, T1)] });
			const bad = d.put("/p/bad.jsonl", {
				rows: [response(2, T2)],
				readFailure: "permission denied",
			});
			const r = record(d.deps);
			expect(await runCli([], r.deps)).toBe(EXIT_OK);
			expect(held(r)).toEqual([1]);
			expect(servedPayload(r).skipped).toEqual({ skipped: 1, total: 2 });
			expect(d.readSince()).toEqual(["/p/bad.jsonl", "/p/ok.jsonl"]);

			// Still failing: read again, still skipped, and the reason is not said a second time.
			const told = r.stderr;
			expect(told).toContain("/p/bad.jsonl");
			expect(await reading(r)).toMatchObject({ skipped: 1, total: 2 });
			expect(d.readSince()).toEqual(["/p/bad.jsonl"]);
			expect(r.stderr).toBe(told);

			// Reads at last: the same stamps as the failed look, and it leaves the count.
			bad.readFailure = undefined;
			const after = await reading(r);
			expect(d.readSince()).toEqual(["/p/bad.jsonl"]);
			expect(after).toMatchObject({ skipped: 0, total: 2 });
			expect(servedPayload(r).skipped).toEqual({ skipped: 0, total: 2 });
			expect(held(r)).toEqual([1, 2]);
			expect(after.newest).toEqual({ claude: T2.toISOString() });

			// And once read it is unchanged like any other file.
			await reading(r);
			expect(d.readSince()).toEqual([]);
		});

		it("is read again after it changed and then failed to read, and its earlier rows are not shown while it fails", async () => {
			const d = disk();
			d.put("/p/ok.jsonl", { rows: [response(1, T1)] });
			const flaky = d.put("/p/flaky.jsonl", { rows: [response(2, T2)] });
			const r = record(d.deps);
			expect(await runCli([], r.deps)).toBe(EXIT_OK);
			expect(held(r)).toEqual([1, 2]);
			d.readSince();

			flaky.size += 10;
			flaky.readFailure = "database is locked";
			await reading(r);
			expect(d.readSince()).toEqual(["/p/flaky.jsonl"]);
			expect(servedPayload(r).skipped).toEqual({ skipped: 1, total: 2 });
			expect(held(r)).toEqual([1]);
			expect(r.stderr).toContain("database is locked");

			// Same stamps as the failed look: read again anyway.
			flaky.readFailure = undefined;
			await reading(r);
			expect(d.readSince()).toEqual(["/p/flaky.jsonl"]);
			expect(servedPayload(r).skipped).toEqual({ skipped: 0, total: 2 });
			expect(held(r)).toEqual([1, 2]);
		});
	});

	describe("an opencode database", () => {
		it("is read at every look, whatever its size and time say, and the other files are not", async () => {
			const d = disk();
			const db = d.put("/data/opencode.db", {
				source: "opencode",
				rows: [response(1, T1, { source: "opencode" })],
			});
			d.put("/p/a.jsonl", { rows: [response(2, T1)] });
			const r = record(d.deps);
			expect(await runCli([], r.deps)).toBe(EXIT_OK);
			expect(d.readSince()).toEqual(["/data/opencode.db", "/p/a.jsonl"]);

			// New rows sit in the -wal file: the main file's size and time have not moved.
			db.rows = [
				response(1, T1, { source: "opencode" }),
				response(32, T3, { source: "opencode" }),
			];
			const after = await reading(r);
			expect(d.readSince()).toEqual(["/data/opencode.db"]);
			expect(held(r)).toEqual([1, 2, 32]);
			expect(after.newest.opencode).toBe(T3.toISOString());

			await reading(r);
			expect(d.readSince()).toEqual(["/data/opencode.db"]);
		});
	});

	describe("a file whose size and time cannot be taken", () => {
		it("is read, and the look goes on with the other files", async () => {
			const d = disk();
			const odd = d.put("/p/odd.jsonl", { rows: [response(1, T1)] });
			const grows = d.put("/p/grows.jsonl", { rows: [response(2, T1)] });
			d.put("/p/steady.jsonl", { rows: [response(4, T1)] });
			const r = record(d.deps);
			expect(await runCli([], r.deps)).toBe(EXIT_OK);
			d.readSince();

			odd.statFailure = "EACCES: permission denied, stat";
			odd.rows = [response(1, T1), response(64, T2)];
			grows.size += 1;
			grows.rows = [response(2, T1), response(128, T3)];
			await reading(r);

			expect(d.readSince()).toEqual(["/p/grows.jsonl", "/p/odd.jsonl"]);
			expect(held(r)).toEqual([1, 2, 4, 64, 128]);
			expect(servedPayload(r).skipped).toEqual({ skipped: 0, total: 3 });
			expect(r.stderr).toBe("");
		});

		it("reports the read's own error, not the stat's, once, when the read throws too", async () => {
			const d = disk();
			const odd = d.put("/p/odd.jsonl", { rows: [response(1, T1)] });
			d.put("/p/ok.jsonl", { rows: [response(2, T1)] });
			const r = record(d.deps);
			expect(await runCli([], r.deps)).toBe(EXIT_OK);
			d.readSince();
			expect(r.stderr).toBe("");

			odd.statFailure = "stat said no";
			odd.readFailure = "read said no";
			await reading(r);
			await reading(r);

			expect(d.readSince()).toEqual(["/p/odd.jsonl", "/p/odd.jsonl"]);
			expect(r.stderr).toContain("couldn't read /p/odd.jsonl (read said no)");
			expect(r.stderr).not.toContain("stat said no");
			expect(r.stderr.match(/read said no/g)).toHaveLength(1);
			expect(held(r)).toEqual([2]);
			expect(servedPayload(r).skipped).toEqual({ skipped: 1, total: 2 });

			// Both clear: the file is read again, reads, and leaves the skipped count.
			odd.statFailure = undefined;
			odd.readFailure = undefined;
			const after = await reading(r);
			expect(d.readSince()).toEqual(["/p/odd.jsonl"]);
			expect(after).toMatchObject({ skipped: 0, total: 2 });
			expect(servedPayload(r).skipped).toEqual({ skipped: 0, total: 2 });
			expect(held(r)).toEqual([1, 2]);
		});
	});

	describe("a response copied into a second file (a resumed session)", () => {
		const resumed = async () => {
			const d = disk();
			const a = d.put("/p/a.jsonl", {
				rows: [response(1, T1), response(2, T2)],
			});
			const r = record(d.deps);
			expect(await runCli([], r.deps)).toBe(EXIT_OK);
			expect(counted(r)).toBe(2);
			d.readSince();
			// The second look finds a file holding a copy of A's second response, and a new one.
			d.put("/p/b.jsonl", {
				rows: [response(2, T2, { sessionId: "ses_resumed" }), response(4, T3)],
			});
			return { d, a, r };
		};

		it("is counted once at the look that finds the copy, though the first file was not read again", async () => {
			const { d, r } = await resumed();
			await reading(r);
			expect(d.readSince()).toEqual(["/p/b.jsonl"]);
			expect(counted(r)).toBe(3);
			expect(held(r)).toEqual([1, 2, 4]);
		});

		it("is still counted once, from the copy, when the first file later disappears", async () => {
			const { d, r } = await resumed();
			await reading(r);
			d.readSince();
			d.files.delete("/p/a.jsonl");
			await reading(r);
			// B was read at the look that found it and has not changed since.
			expect(d.readSince()).toEqual([]);
			expect(counted(r)).toBe(2);
			expect(held(r)).toEqual([2, 4]);
		});
	});

	describe("a look where every file fails to read", () => {
		it("says once that it is still showing what was read before, and reads the failed files again until they read", async () => {
			const d = disk();
			const a = d.put("/p/a.jsonl", { rows: [response(1, T1)] });
			const b = d.put("/p/b.jsonl", { rows: [response(2, T2)] });
			const r = record(d.deps);
			expect(await runCli([], r.deps)).toBe(EXIT_OK);
			d.readSince();

			a.size += 1;
			b.size += 1;
			a.readFailure = "disk gone";
			b.readFailure = "disk gone";
			await reading(r);
			await reading(r);

			// Both failed at the changed look, so both are read again, though the stamps stood still.
			expect(d.readSince()).toEqual([
				"/p/a.jsonl",
				"/p/a.jsonl",
				"/p/b.jsonl",
				"/p/b.jsonl",
			]);
			expect(
				r.stderr.match(/still showing what was read before/g),
			).toHaveLength(1);
			expect(held(r)).toEqual([1, 2]);
			expect(servedPayload(r).skipped).toEqual({ skipped: 0, total: 2 });

			a.readFailure = undefined;
			b.readFailure = undefined;
			a.rows = [response(1, T1), response(16, T3)];
			await reading(r);
			expect(d.readSince()).toEqual(["/p/a.jsonl", "/p/b.jsonl"]);
			expect(held(r)).toEqual([1, 2, 16]);
		});
	});

	it("takes the stamp before reading, so a file that grows during its read is read again at the next look", async () => {
		const d = disk();
		const file = d.put("/p/a.jsonl", { rows: [response(1, T1)] });
		let growDuringRead = true;
		const read = d.deps.read as CliDeps["read"];
		const r = record({
			...d.deps,
			read: async (handle, options) => {
				const rows = await read(handle, options);
				if (growDuringRead) {
					growDuringRead = false;
					file.size += 50;
					file.rows = [response(1, T1), response(16, T2)];
				}
				return rows;
			},
		});
		expect(await runCli([], r.deps)).toBe(EXIT_OK);
		expect(held(r)).toEqual([1]);
		d.readSince();
		await reading(r);
		expect(d.readSince()).toEqual(["/p/a.jsonl"]);
		expect(held(r)).toEqual([1, 16]);
	});
});

// A source whose usage is read from per-session files (Claude Code, Codex) can only show what
// those files still hold: an agent that deletes old ones (Claude Code's cleanupPeriodDays does)
// takes the earlier days with them. The data route says how far back each source reaches
// (myusage-gow.72): the local day its oldest file was last modified, from the file times the look
// already holds, and for opencode, which keeps its history in one database, the day of its
// earliest response.
describe("runCli: the oldest day each source still has (myusage-gow.72)", () => {
	const NOW = new Date(2026, 11, 30, 13);
	/** A local time on the day, mid-afternoon unless said. */
	const mtime = (month: number, day: number, hour = 15): number =>
		new Date(2026, month - 1, day, hour).getTime();

	interface File {
		source: string;
		/** What `stat` says; unset makes it throw. */
		mtimeMs?: number;
		rows: NormalizedUsageRow[];
	}

	const response = (
		id: string,
		source: string,
		at: Date,
	): NormalizedUsageRow => ({ ...row(id, 10), source, timestamp: at });

	/** A disk of files; `stat` and `read` count what they were asked. */
	function disk(files: Map<string, File>) {
		const stats: string[] = [];
		const reads: string[] = [];
		const deps: Partial<CliDeps> = {
			now: () => NOW,
			discover: async () =>
				[...files].map(([path, file]) => ({ source: file.source, path })),
			stat: async (handle) => {
				stats.push(handle.path);
				const { mtimeMs } = files.get(handle.path) as File;
				if (mtimeMs === undefined) throw new Error("no stat for you");
				return { size: 10, mtimeMs };
			},
			read: async (handle) => {
				reads.push(handle.path);
				return (files.get(handle.path) as File).rows;
			},
		};
		return { deps, stats, reads };
	}

	const oldest = (r: Recorded) => servedPayload(r).oldestDays;

	it("reports the day the oldest file was last modified, not the day of the earliest response in it", async () => {
		// A transcript last written on 2026-12-14 that holds a response from 2026-09-01: the file
		// is what is still on disk, and what a cleanup would delete, so its time is the boundary.
		const d = disk(
			new Map([
				[
					"/c/old.jsonl",
					{
						source: "claude",
						mtimeMs: mtime(12, 14),
						rows: [response("a", "claude", new Date(2026, 8, 1, 10))],
					},
				],
			]),
		);
		const r = record(d.deps);
		expect(await runCli([], r.deps)).toBe(EXIT_OK);
		expect(oldest(r)).toEqual({ claude: "2026-12-14" });
	});

	it("takes the oldest of a source's files, and keeps each source's own", async () => {
		const d = disk(
			new Map([
				[
					"/c/new.jsonl",
					{ source: "claude", mtimeMs: mtime(12, 29), rows: [] },
				],
				[
					"/c/old.jsonl",
					{ source: "claude", mtimeMs: mtime(12, 14, 0), rows: [] },
				],
				[
					"/c/mid.jsonl",
					{ source: "claude", mtimeMs: mtime(12, 20), rows: [] },
				],
				["/x/a.jsonl", { source: "codex", mtimeMs: mtime(12, 25), rows: [] }],
				["/x/b.jsonl", { source: "codex", mtimeMs: mtime(9, 7, 23), rows: [] }],
			]),
		);
		const r = record(d.deps);
		expect(await runCli([], r.deps)).toBe(EXIT_OK);
		expect(oldest(r)).toEqual({ claude: "2026-12-14", codex: "2026-09-07" });
	});

	it("reports opencode by its earliest response, never by the time of its database file", async () => {
		const d = disk(
			new Map([
				[
					"/o/opencode.db",
					{
						source: "opencode",
						// A database file written yesterday says nothing about how far back it goes.
						mtimeMs: mtime(12, 29),
						rows: [
							response("o2", "opencode", new Date(2026, 9, 5, 9)),
							response("o1", "opencode", new Date(2026, 8, 1, 12)),
							response("o3", "opencode", new Date(2026, 11, 29, 9)),
						],
					},
				],
				[
					"/c/c.jsonl",
					{
						source: "claude",
						mtimeMs: mtime(12, 14),
						// Earlier than opencode's: it does not move opencode's day.
						rows: [response("c1", "claude", new Date(2026, 7, 1, 9))],
					},
				],
			]),
		);
		const r = record(d.deps);
		expect(await runCli([], r.deps)).toBe(EXIT_OK);
		expect(oldest(r)).toEqual({ opencode: "2026-09-01", claude: "2026-12-14" });
		expect(d.stats).toEqual(["/c/c.jsonl"]);
	});

	it("leaves out a source with no file, and has none at all when nothing was found", async () => {
		const only = disk(
			new Map([
				["/c/c.jsonl", { source: "claude", mtimeMs: mtime(12, 14), rows: [] }],
			]),
		);
		const r = record(only.deps);
		await runCli([], r.deps);
		expect(Object.keys(oldest(r))).toEqual(["claude"]);

		const none = record({ discover: async () => [] });
		await runCli([], none.deps);
		expect(oldest(none)).toEqual({});
	});

	it("leaves out a file whose time cannot be taken, and a source left with none", async () => {
		const d = disk(
			new Map([
				["/c/a.jsonl", { source: "claude", mtimeMs: mtime(12, 20), rows: [] }],
				["/c/b.jsonl", { source: "claude", rows: [] }],
				["/x/a.jsonl", { source: "codex", rows: [] }],
			]),
		);
		const r = record(d.deps);
		expect(await runCli([], r.deps)).toBe(EXIT_OK);
		expect(oldest(r)).toEqual({ claude: "2026-12-20" });
	});

	it("is the same in every window and for every source asked for", async () => {
		const d = disk(
			new Map([
				["/c/c.jsonl", { source: "claude", mtimeMs: mtime(12, 14), rows: [] }],
				["/x/x.jsonl", { source: "codex", mtimeMs: mtime(9, 7), rows: [] }],
			]),
		);
		const r = record(d.deps);
		await runCli([], r.deps);
		const all = oldest(r);
		expect(all).toEqual({ claude: "2026-12-14", codex: "2026-09-07" });
		for (const window of ["today", "7d", "30d", "90d", "mtd"] as const) {
			expect(servedPayload(r, window, "codex").oldestDays, window).toEqual(all);
			expect(servedPayload(r, window).oldestDays, window).toEqual(all);
		}
	});

	it("takes it from the one look's file times: each file is stat-ed and read once, and nothing else is asked of it", async () => {
		const d = disk(
			new Map([
				["/c/a.jsonl", { source: "claude", mtimeMs: mtime(12, 14), rows: [] }],
				["/c/b.jsonl", { source: "claude", mtimeMs: mtime(12, 20), rows: [] }],
				["/x/a.jsonl", { source: "codex", mtimeMs: mtime(9, 7), rows: [] }],
			]),
		);
		const r = record(d.deps);
		await runCli([], r.deps);
		servedPayload(r);
		expect(d.stats.sort()).toEqual(["/c/a.jsonl", "/c/b.jsonl", "/x/a.jsonl"]);
		expect(d.reads.sort()).toEqual(["/c/a.jsonl", "/c/b.jsonl", "/x/a.jsonl"]);
	});

	it("follows the files at the next look: the oldest one deleted moves the day, a source whose files are all gone is dropped", async () => {
		const files = new Map<string, File>([
			["/c/old.jsonl", { source: "claude", mtimeMs: mtime(12, 14), rows: [] }],
			["/c/new.jsonl", { source: "claude", mtimeMs: mtime(12, 22), rows: [] }],
			["/x/x.jsonl", { source: "codex", mtimeMs: mtime(9, 7), rows: [] }],
		]);
		const d = disk(files);
		const r = record(d.deps);
		await runCli([], r.deps);
		expect(oldest(r)).toEqual({ claude: "2026-12-14", codex: "2026-09-07" });

		files.delete("/c/old.jsonl");
		files.delete("/x/x.jsonl");
		await r.served?.site.version();
		expect(oldest(r)).toEqual({ claude: "2026-12-22" });
	});
});

// Days are counted in the time zone of the process (aggregate.ts reads the local calendar), while
// the page draws times in the browser's zone. The data route's answer names the process's zone so
// the page can say so when the two are at different offsets (myusage-gow.92).
describe("runCli: the time zone the days are counted in (myusage-gow.92)", () => {
	let ambientTz: string | undefined;
	beforeEach(() => {
		ambientTz = process.env.TZ;
	});
	afterEach(() => {
		if (ambientTz === undefined) delete process.env.TZ;
		else process.env.TZ = ambientTz;
	});

	it.each(["Asia/Tokyo", "America/New_York", "Europe/Berlin"])(
		"names the process's zone, %s, in the answer",
		async (zone) => {
			process.env.TZ = zone;
			const r = record();
			expect(await runCli([], r.deps)).toBe(EXIT_OK);
			expect(servedPayload(r).timeZone).toBe(zone);
		},
	);

	// What Node makes of a TZ it doesn't know depends on its version (undefined on some,
	// "Etc/Unknown" on others, UTC on others), so the test asks only that the answer carries the
	// key and that what it holds is null or a name Intl can resolve, never a missing key.
	it.each(["Foo/Bar", ""])(
		"always carries a zone that is null or one Intl resolves when TZ is %j",
		async (zone) => {
			process.env.TZ = zone;
			const r = record();
			expect(await runCli([], r.deps)).toBe(EXIT_OK);
			const { timeZone } = servedPayload(r);
			expect(timeZone).not.toBeUndefined();
			if (timeZone !== null) {
				expect(() => Intl.DateTimeFormat("en-US", { timeZone })).not.toThrow();
			}
		},
	);
});
