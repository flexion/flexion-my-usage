// The performance budget (myusage-gow.29): a year of heavy usage - 2,000 responses a day for 365
// days across opencode, Claude Code and Codex and fifteen models, 730,000 rows - must be answered
// by the server in under a second, and drawn into an interactive page in under two, on CI
// hardware.
//
// Each half is measured in a process of its own (src/__tests__/year-server-timing.mjs and
// year-page-timing.mjs, run through tsx like src/index.integration.test.ts runs the entry point).
// A test inside vitest runs under `yarn test`'s coverage, and v8 coverage slows these two by
// nearly three times and by more than half again: the figures would measure the gate. The children
// run the real code (the real runCli and data route; the real App, in jsdom, fed through the real
// loader) with only the scan and the price table stood in for, and report what they saw. The page
// runs as the production build of React that vite ships, not the development build.
import { spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";
import { beforeAll, describe, expect, it, vi } from "vitest";

/** The longest the data route may take to answer one request on a year of heavy usage. */
const SERVER_BUDGET_MS = 1_000;
/** The longest the page may take, from mount to a control answering, on the same year. */
const PAGE_BUDGET_MS = 2_000;
/** The longest a model's drawer may take to open over the same year, from the click to the drawer. */
const DRAWER_BUDGET_MS = 1_000;

// Generating the rows or the payload takes a few seconds before anything is timed.
vi.setConfig({ testTimeout: 120_000, hookTimeout: 360_000 });

const REPO_ROOT = fileURLToPath(new URL("..", import.meta.url));
const SERVER_CHILD = fileURLToPath(
	new URL("./__tests__/year-server-timing.mjs", import.meta.url),
);
const PAGE_CHILD = fileURLToPath(
	new URL("./__tests__/year-page-timing.mjs", import.meta.url),
);
// Named here, and handed to the children, so this test is what vouches for the fixtures as test support.
const SERVER_ROWS = fileURLToPath(
	new URL("./heavy-year.fixtures.ts", import.meta.url),
);
const PAGE_PAYLOAD = fileURLToPath(
	new URL("./web/heavy-year.fixtures.ts", import.meta.url),
);
const PAGE_TSCONFIG = fileURLToPath(
	new URL("./web/tsconfig.json", import.meta.url),
);

/**
 * How many times a child may be run to get within its budget. A runner busy with other work
 * (`yarn test` runs some seventy files at once) can make one run slow; code that is over its
 * budget is over it on every run, so the fastest of a few is what is held to it.
 */
const ATTEMPTS = 3;

/** `run` until `time` of its result is within `budget`, at most ATTEMPTS times; the fastest result. */
function fastest<T>(
	run: () => T,
	time: (result: T) => number,
	budget: number,
): T {
	let best = run();
	for (let attempt = 1; attempt < ATTEMPTS && time(best) >= budget; attempt++) {
		const again = run();
		if (time(again) < time(best)) best = again;
	}
	return best;
}

/** Runs a child to completion and parses the one JSON line it prints. */
function measure<T>(
	script: string,
	args: string[] = [],
	env: Record<string, string> = {},
): T {
	const result = spawnSync(
		process.execPath,
		["--import", "tsx", script, ...args],
		{
			cwd: REPO_ROOT,
			encoding: "utf8",
			timeout: 110_000,
			killSignal: "SIGKILL",
			// Explicit, so nothing of this run's own (vitest's coverage hooks, say) reaches the child.
			env: { PATH: process.env.PATH, ...env },
		},
	);
	expect({ status: result.status, stderr: result.stderr }).toEqual({
		status: 0,
		stderr: "",
	});
	return JSON.parse(result.stdout) as T;
}

interface Answer {
	ms: number;
	status: number;
	days: number;
	responses: number;
	previousResponses: number;
	previousModels: number;
	previousModelResponses: number;
	sources: string[];
	models: number;
	sessions: number;
	breakdown: number;
}

interface DayAnswer {
	ms: number;
	status: number;
	total: number;
	listed: number;
	newestFirst: boolean;
	sources: string[];
}

// The figures below are written out, not read from the fixture that made the rows: a fixture that
// drifted would otherwise move the expectation with it, and the budget would be held to a lighter
// year without anyone seeing it. The year is 730,000 rows: 2,000 responses a day for 365 days,
// 40% opencode, 40% claude, 20% codex.
describe("the data route on a year of heavy usage", () => {
	// Each request is the first of its kind in a process that has answered nothing before it: the
	// figure a reader waits on when they open the page, not a warmed-up average.
	type Run = {
		rows: number;
		requests: Record<string, Answer>;
		look: { newest: string[] };
	};
	let run: Run;
	beforeAll(() => {
		run = fastest(
			() => measure<Run>(SERVER_CHILD, [SERVER_ROWS]),
			(result) => Math.max(...Object.values(result.requests).map((r) => r.ms)),
			SERVER_BUDGET_MS,
		);
	});

	it(`answers the whole year in under ${SERVER_BUDGET_MS} ms`, () => {
		const year = run.requests.year as Answer;
		// The year was really aggregated, not skipped for speed.
		expect(run.rows).toBe(730_000);
		expect(year.status).toBe(200);
		expect(year.days).toBe(365);
		expect(year.responses).toBe(730_000);
		expect(year.sources).toEqual(["opencode", "claude", "codex"]);
		expect(year.models).toBe(15);
		expect(year.sessions).toBe(10);
		expect(year.breakdown).toBe(6_935);
		expect(year.ms).toBeLessThan(SERVER_BUDGET_MS);
	});

	it(`answers one source's year in under ${SERVER_BUDGET_MS} ms`, () => {
		const source = run.requests.source as Answer;
		expect(source.status).toBe(200);
		expect(source.days).toBe(365);
		expect(source.responses).toBe(292_000);
		expect(source.models).toBe(4);
		expect(source.sessions).toBe(10);
		expect(source.breakdown).toBe(1_460);
		expect(source.ms).toBeLessThan(SERVER_BUDGET_MS);
	});

	it(`answers the default 30 days from the same year in under ${SERVER_BUDGET_MS} ms`, () => {
		const recent = run.requests.default as Answer;
		expect(recent.status).toBe(200);
		expect(recent.days).toBe(30);
		expect(recent.responses).toBe(60_000);
		// The 30 days before them hold usage too, for the tiles' change badges.
		expect(recent.previousResponses).toBe(60_000);
		// And each model's own share of them, for the By Model table's change column.
		expect(recent.previousModels).toBe(15);
		expect(recent.previousModelResponses).toBe(60_000);
		expect(recent.models).toBe(15);
		expect(recent.sessions).toBe(10);
		expect(recent.breakdown).toBe(570);
		expect(recent.ms).toBeLessThan(SERVER_BUDGET_MS);
	});

	it(`answers one day's responses in under ${SERVER_BUDGET_MS} ms, all sources and one`, () => {
		// A day of the year holds 2,000 responses; the newest 500 are listed, with the day's full count.
		const day = run.requests.day as unknown as DayAnswer;
		expect(day.status).toBe(200);
		expect(day.total).toBe(2_000);
		expect(day.listed).toBe(500);
		expect(day.newestFirst).toBe(true);
		expect(day.sources).toEqual(["claude", "codex", "opencode"]);
		expect(day.ms).toBeLessThan(SERVER_BUDGET_MS);
		const source = run.requests.daySource as unknown as DayAnswer;
		expect(source.status).toBe(200);
		expect(source.total).toBe(800);
		expect(source.listed).toBe(500);
		expect(source.newestFirst).toBe(true);
		expect(source.sources).toEqual(["claude"]);
		expect(source.ms).toBeLessThan(SERVER_BUDGET_MS);
	});

	it(`answers the next request in under ${SERVER_BUDGET_MS} ms after a live-refresh look`, () => {
		// The look read the same year again and built its columns itself, so the request that follows
		// it finds them ready: the building is the look's cost (reported, not budgeted), not the request's.
		expect(run.look.newest).toEqual(["opencode", "claude", "codex"]);
		const next = run.requests.afterLook as Pick<
			Answer,
			"ms" | "status" | "responses"
		>;
		expect(next.status).toBe(200);
		expect(next.responses).toBe(730_000);
		expect(next.ms).toBeLessThan(SERVER_BUDGET_MS);
	});
});

describe("the page on a year of heavy usage", () => {
	type Run = {
		ms: number;
		sections: number;
		areas: number;
		chart: string | null;
		drawer: {
			before: number;
			opener: string | null;
			ms: number;
			dialogs: number;
			label: string | null;
			chart: string | null;
			bars: number;
		};
	};
	let run: Run;
	beforeAll(() => {
		run = fastest(
			() =>
				measure<Run>(PAGE_CHILD, [PAGE_PAYLOAD], {
					NODE_ENV: "production",
					TSX_TSCONFIG_PATH: PAGE_TSCONFIG,
				}),
			// Over budget on either: the drawer's, scaled to the page's.
			(result) =>
				Math.max(
					result.ms,
					(result.drawer.ms / DRAWER_BUDGET_MS) * PAGE_BUDGET_MS,
				),
			PAGE_BUDGET_MS,
		);
	});

	it(`is interactive within ${PAGE_BUDGET_MS} ms`, () => {
		// The whole year is on the page, not a truncated draw that happens to be quick.
		expect(run.chart).toMatch(/365 days from 2025-06-16 to 2026-06-15/);
		expect(run.sections).toBeGreaterThan(10);
		// And drawn: the chart has its areas, not only its text alternative.
		expect(run.areas).toBeGreaterThanOrEqual(1);
		expect(run.ms).toBeLessThan(PAGE_BUDGET_MS);
	});

	it(`opens a model's drawer over the whole year within ${DRAWER_BUDGET_MS} ms`, () => {
		const { drawer } = run;
		// No drawer was open before the click: the page does not open one itself.
		expect(drawer.before).toBe(0);
		// The first model's button opened one drawer, named for that model...
		expect(drawer.opener ?? "").toMatch(/, show model details$/);
		expect(drawer.dialogs).toBe(1);
		expect(drawer.label).toBe(
			`Model ${(drawer.opener as string).replace(/, show model details$/, "")}`,
		);
		// ...and drew the model across every day of the year, not a truncated window.
		expect(drawer.chart).toMatch(/365 days from 2025-06-16 to 2026-06-15/);
		expect(drawer.bars).toBe(365);
		expect(drawer.ms).toBeLessThan(DRAWER_BUDGET_MS);
	});
});
