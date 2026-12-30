// Child process for src/performance.test.ts (myusage-gow.29): answers the data route's requests on
// a year of heavy usage, outside vitest, and prints how long each took and a few facts about the
// answer. Run as `node --import tsx <this file> <the rows fixture>`. It runs in a process of its own, with no
// coverage instrumentation beside it, so the figures are the server's and not the gate's: v8
// coverage slows the aggregation to nearly three times its time, and a budget measured through it
// would say more about the gate than about the server.
//
// What is timed is what a browser's request waits on, through the real runCli and the real data
// route: every section's aggregation, the previous-window comparison, the JSON and the body. Only
// the scan and the price table are stood in for (the fixture's rows arrive already priced). The
// rows are read into columns before the first request, as runCli does for its start-up summary,
// outside the timing. A live-refresh look (the version route) reads the rows into columns afresh,
// as the start-up scan does, so the look is where that building is paid, not a data request: the
// look is timed and reported but not held to the budget (its time is the stand-in's own
// de-duplication and the table's build for 730,000 rows, where a real scan adds I/O), and the
// request after it, for the whole year, is held to the budget.
import { pathToFileURL } from "node:url";
import { runCli } from "../cli.ts";
import { DATA_PATH, reply } from "../server.ts";
import { DAY_PATH } from "../usage-day.ts";

// The rows' fixture is named by the test that runs this, so the test is what vouches for it.
const { heavyYearRows } = await import(pathToFileURL(process.argv[2]).href);

const NOW = new Date(2026, 5, 15, 12);
const YEAR = "window=custom&from=2025-06-16&to=2026-06-15";
const rows = heavyYearRows(NOW);

let site;
await runCli([], {
	nodeVersion: "26.13.0",
	readPackageJson: async () => "{}",
	discover: async () => [{ source: "opencode", path: "memory" }],
	// Never asked: an opencode database is read at every look.
	stat: async () => ({ size: 0, mtimeMs: 0 }),
	// The same rows from every look, as the scan of an unchanged database gives them.
	read: async () => [...rows],
	price: async (read) => read,
	priceAgain: async (read) => read,
	loadAssets: async () => new Map(),
	serve: async (served) => {
		site = served;
		return {
			url: "http://127.0.0.1:0/",
			port: 0,
			close: async () => {},
			closed: new Promise(() => {}),
		};
	},
	openBrowser: async () => {},
	now: () => NOW,
	stdout: () => {},
	stderr: () => {},
});

// Each request is the first of its kind in this process, in this order: the figure a reader waits
// on when they open the page, not a warmed-up average.
const requests = {};
for (const [name, search] of [
	["year", YEAR],
	["source", `${YEAR}&source=claude`],
	["default", "window=30d"],
]) {
	const started = performance.now();
	const answer = await reply(
		"GET",
		`${DATA_PATH}?${search}`,
		"127.0.0.1",
		site,
	);
	const ms = performance.now() - started;
	const payload = JSON.parse(answer.body.toString());
	requests[name] = {
		ms,
		status: answer.status,
		days: payload.days.length,
		responses: payload.days.reduce((n, day) => n + day.responses, 0),
		previousResponses: payload.previous.responses,
		previousModels: payload.previousByModel.length,
		previousModelResponses: payload.previousByModel.reduce(
			(n, model) => n + model.responses,
			0,
		),
		sources: payload.sources,
		models: new Set(payload.days.flatMap((day) => Object.keys(day.byModel)))
			.size,
		sessions: payload.sessions.length,
		breakdown: payload.breakdown.length,
	};
}

// One day's responses (the Daily Cost drawer's list, myusage-gow.32), asked of the same year the
// same way: first of its kind, for every source and then for one. A day holds 2,000 responses,
// of which the newest 500 are listed.
for (const [name, search] of [
	["day", "day=2026-03-10"],
	["daySource", "day=2026-03-10&source=claude"],
]) {
	const started = performance.now();
	const answer = await reply("GET", `${DAY_PATH}?${search}`, "127.0.0.1", site);
	const ms = performance.now() - started;
	const body = JSON.parse(answer.body.toString());
	requests[name] = {
		ms,
		status: answer.status,
		total: body.total,
		listed: body.responses.length,
		newestFirst: body.responses.every(
			(response, i) => i === 0 || body.responses[i - 1].time >= response.time,
		),
		sources: [
			...new Set(body.responses.map((response) => response.source)),
		].sort(),
	};
}

// The page's change check: a look at the sources again, and then the request a reader makes next,
// for the whole year. The request is held to the budget; the look is reported only.
const check = performance.now();
const reading = await site.version();
const versionMs = performance.now() - check;
const next = performance.now();
const after = await reply("GET", `${DATA_PATH}?${YEAR}`, "127.0.0.1", site);
const afterMs = performance.now() - next;
requests.afterLook = {
	ms: afterMs,
	status: after.status,
	responses: JSON.parse(after.body.toString()).days.reduce(
		(n, day) => n + day.responses,
		0,
	),
};
process.stdout.write(
	`${JSON.stringify({
		rows: rows.length,
		requests,
		look: { ms: versionMs, newest: Object.keys(JSON.parse(reading).newest) },
	})}\n`,
);
process.exit(0);
