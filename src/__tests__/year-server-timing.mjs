// Child process for src/performance.test.ts (myusage-gow.29): answers the data route's requests on
// a year of heavy usage, outside vitest, and prints how long each took and a few facts about the
// answer. Run as `node --import tsx <this file>`. It runs in a process of its own, with no
// coverage instrumentation beside it, so the figures are the server's and not the gate's: v8
// coverage slows the aggregation to nearly three times its time, and a budget measured through it
// would say more about the gate than about the server.
//
// What is timed is what a browser's request waits on, through the real runCli and the real data
// route: every section's aggregation, the previous-window comparison, the JSON and the body. Only
// the scan and the price table are stood in for (the fixture's rows arrive already priced), and
// the rows are read into columns once, as the server does before it listens, outside the timing.
import { runCli } from "../cli.ts";
import { heavyYearRows } from "../heavy-year.fixtures.ts";
import { DATA_PATH, reply } from "../server.ts";

const NOW = new Date(2026, 5, 15, 12);
const YEAR = "window=custom&from=2025-06-16&to=2026-06-15";
const rows = heavyYearRows(NOW);

let site;
await runCli([], {
	nodeVersion: "26.13.0",
	readPackageJson: async () => "{}",
	discover: async () => [{ source: "opencode", path: "memory" }],
	read: async () => rows,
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
		sources: payload.sources,
		models: new Set(payload.days.flatMap((day) => Object.keys(day.byModel)))
			.size,
		sessions: payload.sessions.length,
		breakdown: payload.breakdown.length,
	};
}
process.stdout.write(`${JSON.stringify({ rows: rows.length, requests })}\n`);
process.exit(0);
