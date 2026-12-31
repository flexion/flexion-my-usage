// @vitest-environment jsdom
// Live refresh on the page (myusage-gow.28): while the page is open it checks, every minute and
// only while the tab is visible, whether new usage landed; it refetches the full payload only
// when the check says something changed, and says how fresh what it shows is. The minute and the
// tab are a hand-turned PollEnv (see livePolling.fixtures.ts); the check and the data are fakes
// behind App's own props.
import {
	act,
	cleanup,
	fireEvent,
	render,
	screen,
	waitFor,
	within,
} from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { DayResponses } from "../usage-day";
import type { UsagePayload } from "../usage-payload";
import type { UsageVersion } from "../usage-version";
import type { WindowSelection } from "../usage-window";
import { App } from "./App";
import { loadUsage } from "./api";
import { holdCaughtErrorReports } from "./caughtErrors.fixtures.js";
import { cacheLatency } from "./lib/latency.fixtures.js";
import { fakePollEnv } from "./lib/livePolling.fixtures";
import { neverLoadDay } from "./loadDay.fixtures.js";

beforeEach(() => {
	window.history.replaceState(null, "", "/");
});
afterEach(cleanup);

const noSave = () => {};

const EMPTY_DAY = {
	byModel: {},
	bySource: {},
	notionalCost: 0,
	tokens: 0,
	responses: 0,
	tokenBuckets: {
		input: 0,
		output: 0,
		reasoning: 0,
		cacheRead: 0,
		cacheWrite: 0,
	},
};

/**
 * A quiet window (two days, no usage) whose only mark is the number of usage files it says were scanned, so a test can
 * tell which answer is on the page: "1 of 3 usage files could not be read" is the third answer. It
 * carries `version`, the reading of the snapshot it was built from (myusage-gow.63): the page's
 * baseline for the next check.
 */
function payload(
	generation: number,
	laterDayResponses = 0,
	version: UsageVersion = reading({ claude: "t1" }),
	laterDayCost = 0,
): UsagePayload {
	return {
		days: [
			{ day: "2026-09-01", ...EMPTY_DAY },
			{
				day: "2026-09-02",
				...EMPTY_DAY,
				responses: laterDayResponses,
				notionalCost: laterDayCost,
			},
		],
		toolDays: [
			{ day: "2026-09-01", toolReportingResponses: 0, toolUsingResponses: 0 },
			{ day: "2026-09-02", toolReportingResponses: 0, toolUsingResponses: 0 },
		],
		previous: { notionalCost: 0, tokens: 0, responses: 0 },
		previousByModel: [],
		rates: [],
		pricedTokens: [],
		efficiency: {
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
		},
		skills: { reportingResponses: 0, bySkill: [] },
		latency: {
			sources: [],
			byModel: [],
			overall: null,
			buckets: [0, 0, 0, 0, 0, 0, 0],
			byCacheBehavior: cacheLatency(),
		},
		projects: [],
		sessions: [],
		sessionCount: 0,
		breakdown: [],
		sources: ["claude", "codex"],
		planMonthlyPrice: null,
		skipped: { skipped: 1, total: generation },
		oldestDays: {},
		timeZone: "UTC",
		reading: version,
	};
}
const onPage = (generation: number) =>
	`1 of ${generation} usage file${generation === 1 ? "" : "s"} could not be read - see terminal for details.`;

/** A check's answer: the newest usage per source, and how many usage files failed of how many. */
const reading = (
	newest: Record<string, string>,
	skipped = 1,
	total = 1,
): UsageVersion => ({ newest, skipped, total });

const START = new Date(2026, 2, 15, 12, 0, 0);
const MINUTE = 60_000;

/** A page with a fake server behind it: `server.version` is what a check will see next. */
function setup(
	startHidden = false,
	failing = false,
	loadDay: (
		day: string,
		source: string | null,
	) => Promise<DayResponses> = neverLoadDay,
	cost = 0,
) {
	const fake = fakePollEnv(startHidden);
	const server = {
		version: reading({ claude: "t1" }),
		generation: 1,
		/** How many responses the answer's second day holds: what a test moves to change that day. */
		laterDayResponses: 0,
		/** What the answer's second day cost: the window's notional cost, as its first day is quiet. */
		cost,
		/** The change check throws while this is set. */
		failing,
		/** A check that has read the version waits for this before answering. */
		hold: undefined as Promise<void> | undefined,
	};
	const clock = { now: START };
	const loads: [WindowSelection, string | null][] = [];
	const load = vi.fn(async (window: WindowSelection, source: string | null) => {
		loads.push([window, source]);
		return payload(
			server.generation,
			server.laterDayResponses,
			{ ...server.version },
			server.cost,
		);
	});
	const loadVersion = vi.fn(async () => {
		if (server.failing) throw new Error("server went away");
		const seen = { ...server.version };
		await server.hold;
		return seen;
	});
	const view = render(
		<App
			loadDay={loadDay}
			save={noSave}
			load={load}
			now={() => clock.now}
			live={{ loadVersion, env: fake.env }}
		/>,
	);
	/** New usage lands: the version moves, and the next full answer is a new one. */
	const land = (version: UsageVersion) => {
		server.version = version;
		server.generation += 1;
	};
	/** A minute passes on the page's clock and the poll timer fires. */
	const minute = async () => {
		clock.now = new Date(clock.now.getTime() + MINUTE);
		await act(async () => {
			fake.tick();
		});
	};
	return {
		fake,
		server,
		clock,
		load,
		loads,
		loadVersion,
		view,
		land,
		minute,
	};
}

/**
 * Waits until the page is watching for new usage: its poll is scheduled and its visibility listener
 * attached. An answer on screen is not that: React commits the answer first and runs the effect
 * that starts the poll after it, so a minute turned right after the answer shows can fall on a page
 * that has no timer yet and do nothing. The scheduling is what a check needs, so it is what the test waits for.
 */
async function watching(fake: ReturnType<typeof fakePollEnv>) {
	await waitFor(() => expect(fake.listeners()).toBe(1));
}

/** The page has taken in its first answer, and with it its baseline: no check has been made. */
async function ready(t: ReturnType<typeof setup>, generation = 1) {
	await screen.findByText(onPage(generation));
	await watching(t.fake);
	return t;
}

describe("App: live refresh", () => {
	it("moves the tab's title with a refresh, with no reload, and with a window pick", async () => {
		const t = setup(false, false, neverLoadDay, 11);
		await ready(t);
		expect(document.title).toBe("$11.00 · Last 30 days - my-usage");
		t.server.cost = 12.5;
		t.land(reading({ claude: "t2" }));
		await t.minute();
		await screen.findByText(onPage(2));
		expect(t.load).toHaveBeenCalledTimes(2);
		expect(document.title).toBe("$12.50 · Last 30 days - my-usage");
		fireEvent.click(screen.getByRole("button", { name: "7 days" }));
		await waitFor(() =>
			expect(document.title).toBe("$12.50 · Last 7 days - my-usage"),
		);
	});

	it("says the usage was just updated once it has loaded", async () => {
		await ready(setup());
		expect(screen.getByText("Updated just now")).toBeTruthy();
	});

	it("says nothing about freshness while the first answer is still loading", () => {
		render(
			<App
				loadDay={neverLoadDay}
				save={noSave}
				load={() => new Promise(() => {})}
				live={{
					loadVersion: async () => reading({}),
					env: fakePollEnv().env,
				}}
			/>,
		);
		expect(screen.queryByText(/^Updated /)).toBeNull();
	});

	it("does not refetch the payload when the check finds nothing new, and the line ages", async () => {
		const t = await ready(setup());
		await t.minute();
		expect(t.load).toHaveBeenCalledTimes(1);
		expect(screen.getByText("Updated 1 minute ago")).toBeTruthy();
		await t.minute();
		expect(t.load).toHaveBeenCalledTimes(1);
		expect(screen.getByText("Updated 2 minutes ago")).toBeTruthy();
	});

	it("on Today refetches at every check, as the comparison with yesterday by the same time moves with the clock, though nothing new landed", async () => {
		window.history.replaceState(null, "", "/?window=today");
		const t = await ready(setup());
		expect(t.load).toHaveBeenCalledTimes(1);
		await t.minute();
		expect(t.load).toHaveBeenCalledTimes(2);
		await t.minute();
		expect(t.load).toHaveBeenCalledTimes(3);
		expect(t.loads).toEqual([
			["today", null],
			["today", null],
			["today", null],
		]);
	});

	it("on 7 days, refetches nothing while the version is unchanged", async () => {
		window.history.replaceState(null, "", "/?window=7d");
		const t = await ready(setup());
		await t.minute();
		await t.minute();
		expect(t.loadVersion).toHaveBeenCalledTimes(2);
		expect(t.load).toHaveBeenCalledTimes(1);
	});

	it("refetches the full payload when usage landed, shows the new answer, and the line resets", async () => {
		const t = await ready(setup());
		await t.minute();
		t.land(reading({ claude: "t2" }));
		await t.minute();
		await screen.findByText(onPage(2));
		expect(t.load).toHaveBeenCalledTimes(2);
		expect(screen.queryByText(onPage(1))).toBeNull();
		expect(screen.getByText("Updated just now")).toBeTruthy();
	});

	it("takes its baseline from the payload it refetched, not from the check that asked for it: usage landing while the refetch is on its way is not refetched again", async () => {
		const t = await ready(setup());
		// A check sees t2 and is held; t3 lands before the refetch it causes is made, so the payload
		// is built from a snapshot reading t3 while the check answered t2.
		t.land(reading({ claude: "t2" }));
		let release: () => void = () => {};
		t.server.hold = new Promise<void>((resolve) => {
			release = resolve;
		});
		await act(async () => {
			t.fake.tick();
		});
		t.land(reading({ claude: "t3" }));
		await act(async () => {
			release();
		});
		await screen.findByText(onPage(3));
		expect(t.load).toHaveBeenCalledTimes(2);
		expect(t.loadVersion).toHaveBeenCalledTimes(1);
		t.server.hold = undefined;
		// The next check answers t3, the payload's reading. A baseline taken from the earlier
		// check's t2 would refetch here.
		await t.minute();
		expect(t.loadVersion).toHaveBeenCalledTimes(2);
		expect(t.load).toHaveBeenCalledTimes(2);
	});

	it("refetches exactly once when the payload reads T1 and the check answers T2, and again for nothing once the payload reads T2", async () => {
		const fake = fakePollEnv();
		const T1 = reading({ claude: "t1" });
		const T2 = reading({ claude: "t2" });
		// The check always answers T2; the first payload reads T1, the refetched one T2.
		let asked = 0;
		const load = vi.fn(async () => {
			asked += 1;
			return payload(asked, 0, asked === 1 ? T1 : T2);
		});
		const loadVersion = vi.fn(async () => ({ ...T2 }));
		render(
			<App
				loadDay={neverLoadDay}
				save={noSave}
				load={load}
				live={{ loadVersion, env: fake.env }}
			/>,
		);
		await screen.findByText(onPage(1));
		await watching(fake);
		expect(loadVersion).not.toHaveBeenCalled();
		await act(async () => {
			fake.tick();
		});
		await screen.findByText(onPage(2));
		expect(load).toHaveBeenCalledTimes(2);
		await act(async () => {
			fake.tick();
		});
		await act(async () => {
			fake.tick();
		});
		expect(loadVersion).toHaveBeenCalledTimes(3);
		expect(load).toHaveBeenCalledTimes(2);
	});

	it("refetches the window and source on show now, the same ones it loaded", async () => {
		window.history.replaceState(null, "", "/?window=7d&source=claude");
		const t = await ready(setup());
		expect(t.loads).toEqual([["7d", "claude"]]);
		t.land(reading({ claude: "t2" }));
		await t.minute();
		await screen.findByText(onPage(2));
		expect(t.loads).toEqual([
			["7d", "claude"],
			["7d", "claude"],
		]);
	});

	it("keeps the page in place while refetching: the old answer stays, with no loading skeleton", async () => {
		window.history.replaceState(null, "", "/");
		const fake = fakePollEnv();
		let generation = 1;
		let release: (() => void) | undefined;
		let version: UsageVersion = reading({ claude: "t1" });
		const load = vi.fn(async () => {
			const answer = payload(generation, 0, { ...version });
			if (generation > 1) {
				await new Promise<void>((resolve) => {
					release = resolve;
				});
			}
			return answer;
		});
		render(
			<App
				loadDay={neverLoadDay}
				save={noSave}
				load={load}
				live={{ loadVersion: async () => ({ ...version }), env: fake.env }}
			/>,
		);
		await screen.findByText(onPage(1));
		await watching(fake);
		generation = 2;
		version = reading({ claude: "t2" });
		await act(async () => {
			fake.tick();
		});
		await waitFor(() => expect(load).toHaveBeenCalledTimes(2));
		expect(screen.getByText(onPage(1))).toBeTruthy();
		expect(screen.queryByLabelText("Loading usage")).toBeNull();
		await act(async () => {
			release?.();
		});
		await screen.findByText(onPage(2));
	});

	it("stays quiet when the refetch fails, keeps the old answer, and tries again next minute", async () => {
		const fake = fakePollEnv();
		let generation = 1;
		let failing = false;
		let version: UsageVersion = reading({ claude: "t1" });
		const load = vi.fn(async () => {
			if (failing) throw new Error("couldn't load usage data (HTTP 500)");
			return payload(generation, 0, { ...version });
		});
		render(
			<App
				loadDay={neverLoadDay}
				save={noSave}
				load={load}
				live={{ loadVersion: async () => ({ ...version }), env: fake.env }}
			/>,
		);
		await screen.findByText(onPage(1));
		await watching(fake);
		generation = 2;
		version = reading({ claude: "t2" });
		failing = true;
		await act(async () => {
			fake.tick();
		});
		await waitFor(() => expect(load).toHaveBeenCalledTimes(2));
		expect(screen.queryByRole("alert")).toBeNull();
		expect(screen.getByText(onPage(1))).toBeTruthy();
		failing = false;
		await act(async () => {
			fake.tick();
		});
		await screen.findByText(onPage(2));
		expect(load).toHaveBeenCalledTimes(3);
	});

	it("says the server can no longer be reached after two failed checks in a row, in a polite status region, and keeps the numbers", async () => {
		const t = await ready(setup());
		t.server.failing = true;
		await t.minute();
		expect(screen.queryByText(/Can't reach my-usage/)).toBeNull();
		expect(screen.getByText("Updated 1 minute ago")).toBeTruthy();
		await t.minute();
		const notice = await screen.findByText(/Can't reach my-usage/);
		// The first failed check ran a minute after START (12:00), so that is the time named.
		expect(notice.textContent).toContain("since 12:01 - ");
		expect(notice.getAttribute("role")).toBe("status");
		expect(screen.queryByRole("alert")).toBeNull();
		expect(screen.queryByText(/^Updated /)).toBeNull();
		expect(screen.getByText(onPage(1))).toBeTruthy();
	});

	it("starts the count over on a check that works: fail, work, fail shows no notice", async () => {
		const t = await ready(setup());
		t.server.failing = true;
		await t.minute();
		t.server.failing = false;
		await t.minute();
		t.server.failing = true;
		await t.minute();
		expect(screen.queryByText(/Can't reach my-usage/)).toBeNull();
		// All three checks finished, the last one failing: one failure in a row.
		expect(screen.getByText("Updated 3 minutes ago")).toBeTruthy();
	});

	it("announces only the notice: the age is outside any live region and the notice is inside a polite status one", async () => {
		const t = await ready(setup());
		const live = "[role=status], [role=alert], [role=log], [aria-live]";
		expect(screen.getByText("Updated just now").closest(live)).toBeNull();
		await t.minute();
		expect(screen.getByText("Updated 1 minute ago").closest(live)).toBeNull();
		t.server.failing = true;
		await t.minute();
		await t.minute();
		const notice = await screen.findByText(/Can't reach my-usage/);
		expect(notice.closest(live)).toBe(notice);
		expect(notice.getAttribute("role")).toBe("status");
		expect(notice.closest("[aria-live=assertive], [role=alert]")).toBeNull();
	});

	it("starts the count over when a window is picked: the new answer clears the notice", async () => {
		const t = await ready(setup());
		t.server.failing = true;
		await t.minute();
		await t.minute();
		await screen.findByText(/Can't reach my-usage/);
		fireEvent.click(screen.getByRole("button", { name: "7 days" }));
		await screen.findByText("Updated just now");
		expect(screen.queryByText(/Can't reach my-usage/)).toBeNull();
	});

	it("clears the notice on the next check that works, with the reading unchanged and no new request for the data", async () => {
		const t = await ready(setup());
		t.server.failing = true;
		await t.minute();
		await t.minute();
		await screen.findByText(/Can't reach my-usage/);
		t.server.failing = false;
		await t.minute();
		await waitFor(() =>
			expect(screen.queryByText(/Can't reach my-usage/)).toBeNull(),
		);
		expect(screen.getByText("Updated 3 minutes ago")).toBeTruthy();
		expect(t.load).toHaveBeenCalledTimes(1);
	});

	it("counts a failed refetch after the reading changed as a failed check", async () => {
		const fake = fakePollEnv();
		let version: UsageVersion = reading({ claude: "t1" });
		let failing = false;
		const load = vi.fn(async () => {
			if (failing) throw new Error("couldn't load usage data (HTTP 500)");
			return payload(1, 0, { ...version });
		});
		render(
			<App
				loadDay={neverLoadDay}
				save={noSave}
				load={load}
				live={{ loadVersion: async () => ({ ...version }), env: fake.env }}
			/>,
		);
		await screen.findByText(onPage(1));
		await watching(fake);
		version = reading({ claude: "t2" });
		failing = true;
		await act(async () => {
			fake.tick();
		});
		expect(screen.queryByText(/Can't reach my-usage/)).toBeNull();
		await act(async () => {
			fake.tick();
		});
		expect(load).toHaveBeenCalledTimes(3);
		await screen.findByText(/Can't reach my-usage/);
	});

	it("counts no failure for a tab that is hidden: failed checks resume the count where it was once the tab is shown", async () => {
		const t = await ready(setup());
		t.server.failing = true;
		await t.minute();
		t.fake.setHidden(true);
		const checks = t.loadVersion.mock.calls.length;
		await t.minute();
		await t.minute();
		await t.minute();
		expect(t.loadVersion.mock.calls.length).toBe(checks);
		expect(screen.queryByText(/Can't reach my-usage/)).toBeNull();
		// Shown again, the check made at once is the second failure, not a third.
		await act(async () => {
			t.fake.setHidden(false);
		});
		await screen.findByText(/Can't reach my-usage since 12:01 - /);
	});

	it("counts no failure for a check that fails after the tab was hidden", async () => {
		const fake = fakePollEnv();
		const rejections: ((reason: Error) => void)[] = [];
		render(
			<App
				loadDay={neverLoadDay}
				save={noSave}
				load={async () => payload(1)}
				live={{
					loadVersion: () =>
						new Promise((_, reject) => {
							rejections.push(reject);
						}),
					env: fake.env,
				}}
			/>,
		);
		await screen.findByText(onPage(1));
		await watching(fake);
		await act(async () => {
			fake.tick();
		});
		await act(async () => {
			rejections[0]?.(new Error("server went away"));
		});
		// A second check is in flight when the tab is hidden; it fails, and counts for nothing.
		await act(async () => {
			fake.tick();
		});
		expect(rejections).toHaveLength(2);
		fake.setHidden(true);
		await act(async () => {
			rejections[1]?.(new Error("server went away"));
		});
		expect(screen.queryByText(/Can't reach my-usage/)).toBeNull();
		// Shown again, the check made at once fails: that is the second failure, not a third, so
		// the one dropped above did not reset the count.
		await act(async () => {
			fake.setHidden(false);
		});
		await act(async () => {
			rejections[2]?.(new Error("server went away"));
		});
		await screen.findByText(/Can't reach my-usage/);
	});

	it("pauses while the tab is hidden: no check is scheduled, and nothing is fetched", async () => {
		const t = await ready(setup());
		expect(t.fake.scheduled()).toEqual([60_000]);
		t.fake.setHidden(true);
		expect(t.fake.scheduled()).toEqual([]);
		const checks = t.loadVersion.mock.calls.length;
		await t.minute();
		await t.minute();
		expect(t.loadVersion.mock.calls.length).toBe(checks);
		expect(t.load).toHaveBeenCalledTimes(1);
	});

	it("checks at once when the tab is visible again, and picks up what landed meanwhile", async () => {
		const t = await ready(setup());
		t.fake.setHidden(true);
		t.land(reading({ claude: "t2" }));
		await act(async () => {
			t.fake.setHidden(false);
		});
		await screen.findByText(onPage(2));
		expect(t.load).toHaveBeenCalledTimes(2);
		expect(t.fake.scheduled()).toEqual([60_000]);
	});

	it("loads its answer when opened in a hidden tab, and starts polling only once it is shown", async () => {
		const t = await ready(setup(true));
		expect(t.fake.scheduled()).toEqual([]);
		await act(async () => {
			t.fake.setHidden(false);
		});
		expect(t.fake.scheduled()).toEqual([60_000]);
	});

	it("offers a source that first shows up in a refetched answer", async () => {
		const fake = fakePollEnv();
		let version: UsageVersion = reading({ claude: "t1" });
		let sources = ["claude", "codex"];
		const load = vi.fn(async () => ({
			...payload(1, 0, { ...version }),
			sources,
		}));
		render(
			<App
				loadDay={neverLoadDay}
				save={noSave}
				load={load}
				live={{ loadVersion: async () => ({ ...version }), env: fake.env }}
			/>,
		);
		await screen.findByText(onPage(1));
		await watching(fake);
		const offered = () =>
			within(screen.getByRole("group", { name: "Source" }))
				.getAllByRole("button")
				.map((b) => b.textContent);
		expect(offered()).toEqual(["All", "Claude Code", "Codex"]);
		// A new source starts being used: the next check sees it and refetches.
		version = reading({ claude: "t1", opencode: "t2" });
		sources = ["claude", "codex", "opencode"];
		await act(async () => {
			fake.tick();
		});
		await waitFor(() => expect(load).toHaveBeenCalledTimes(2));
		await waitFor(() => expect(offered()).toContain("opencode"));
	});

	it("stops polling and drops its listener when the page goes away", async () => {
		const t = await ready(setup());
		expect(t.fake.scheduled()).toEqual([60_000]);
		expect(t.fake.listeners()).toBe(1);
		t.view.unmount();
		expect(t.fake.scheduled()).toEqual([]);
		expect(t.fake.listeners()).toBe(0);
	});

	it("does not start polling while a custom range it cannot show is being explained", async () => {
		window.history.replaceState(
			null,
			"",
			"/?window=custom&from=2026-03-10&to=2026-03-01",
		);
		const t = setup();
		await act(async () => {});
		expect(t.load).not.toHaveBeenCalled();
		expect(t.fake.scheduled()).toEqual([]);
		expect(screen.queryByText(/^Updated /)).toBeNull();
		// Fixed with a range it can show: the page loads it, and only then starts polling.
		fireEvent.change(screen.getByLabelText("Start date"), {
			target: { value: "2026-03-01" },
		});
		fireEvent.change(screen.getByLabelText("End date"), {
			target: { value: "2026-03-10" },
		});
		fireEvent.click(screen.getByRole("button", { name: "Apply" }));
		await screen.findByText(onPage(1));
		await watching(t.fake);
		expect(t.loads).toEqual([[{ from: "2026-03-01", to: "2026-03-10" }, null]]);
		expect(t.fake.scheduled()).toEqual([60_000]);
		expect(screen.getByText("Updated just now")).toBeTruthy();
	});

	it("shows no freshness line when no live check is given", async () => {
		render(
			<App
				loadDay={neverLoadDay}
				save={noSave}
				load={async () => payload(1)}
			/>,
		);
		await screen.findByText(onPage(1));
		expect(screen.queryByText(/^Updated /)).toBeNull();
	});

	it("keeps ageing while one check fails: the line says how stale it is, with no alert", async () => {
		const t = await ready(setup());
		t.server.failing = true;
		await t.minute();
		expect(t.loadVersion).toHaveBeenCalledTimes(1);
		expect(screen.getByText("Updated 1 minute ago")).toBeTruthy();
		expect(screen.queryByRole("alert")).toBeNull();
		// The numbers already on show stay.
		expect(screen.getByText(onPage(1))).toBeTruthy();
		expect(t.load).toHaveBeenCalledTimes(1);
	});

	it("opens on one request: no version is asked for before the first poll, and the page is ready as soon as the payload loads", async () => {
		const t = setup();
		await screen.findByText(onPage(1));
		expect(t.loadVersion).not.toHaveBeenCalled();
		expect(t.load).toHaveBeenCalledTimes(1);
		expect(screen.getByText("Updated just now")).toBeTruthy();
		await watching(t.fake);
		expect(t.loadVersion).not.toHaveBeenCalled();
		expect(t.fake.scheduled()).toEqual([60_000]);
	});

	it("shows the loaded figures and 'Updated just now' though the version check never answers", async () => {
		const fake = fakePollEnv();
		const loadVersion = vi.fn(() => new Promise<UsageVersion>(() => {}));
		render(
			<App
				loadDay={neverLoadDay}
				save={noSave}
				load={async () => payload(1)}
				live={{ loadVersion, env: fake.env }}
			/>,
		);
		await screen.findByText(onPage(1));
		expect(screen.getByText("Updated just now")).toBeTruthy();
		expect(screen.queryByLabelText("Loading usage")).toBeNull();
		expect(loadVersion).not.toHaveBeenCalled();
	});

	it("calls loadVersion once at the first poll a minute later: an equal reading refetches nothing, a different one refetches once", async () => {
		const t = await ready(setup());
		expect(t.loadVersion).not.toHaveBeenCalled();
		await t.minute();
		expect(t.loadVersion).toHaveBeenCalledTimes(1);
		expect(t.load).toHaveBeenCalledTimes(1);
		t.land(reading({ claude: "t2" }));
		await t.minute();
		await screen.findByText(onPage(2));
		expect(t.loadVersion).toHaveBeenCalledTimes(2);
		expect(t.load).toHaveBeenCalledTimes(2);
		// The baseline is now the refetched payload's reading: the same answer again refetches nothing.
		await t.minute();
		expect(t.loadVersion).toHaveBeenCalledTimes(3);
		expect(t.load).toHaveBeenCalledTimes(2);
	});

	it("takes the baseline from the payload at every window pick, with no version request: a landing already in the new payload is not refetched", async () => {
		const t = await ready(setup());
		// Usage lands before the reader picks 7 days: the 7-day payload is built from a snapshot that has it.
		t.land(reading({ claude: "t2" }));
		fireEvent.click(screen.getByRole("button", { name: "7 days" }));
		await screen.findByText(onPage(2));
		await watching(t.fake);
		expect(t.load).toHaveBeenCalledTimes(2);
		expect(t.loadVersion).not.toHaveBeenCalled();
		await t.minute();
		// The check answers t2, the reading the shown payload came from: nothing to refetch.
		expect(t.loadVersion).toHaveBeenCalledTimes(1);
		expect(t.load).toHaveBeenCalledTimes(2);
		// Later landings are still seen.
		t.land(reading({ claude: "t3" }));
		await t.minute();
		await screen.findByText(onPage(3));
		expect(t.loads.map(([window]) => window)).toEqual(["30d", "7d", "7d"]);
	});

	it("takes the baseline from the payload at a source pick, with no version request", async () => {
		const t = await ready(setup());
		t.land(reading({ claude: "t2" }));
		fireEvent.click(screen.getByRole("button", { name: "Codex" }));
		await screen.findByText(onPage(2));
		await watching(t.fake);
		expect(t.loads.map(([, source]) => source)).toEqual([null, "codex"]);
		expect(t.loadVersion).not.toHaveBeenCalled();
		await t.minute();
		expect(t.loadVersion).toHaveBeenCalledTimes(1);
		expect(t.load).toHaveBeenCalledTimes(2);
	});

	it("misses nothing that lands after the payload's snapshot: the first check refetches when it reads newer than the payload", async () => {
		const fake = fakePollEnv();
		let version: UsageVersion = reading({ claude: "t1" });
		const load = vi.fn(async () => {
			// The payload is built from the snapshot taken now; usage lands just after it.
			const answer = payload(1, 0, { ...version });
			version = reading({ claude: "t2" });
			return answer;
		});
		render(
			<App
				loadDay={neverLoadDay}
				save={noSave}
				load={load}
				live={{ loadVersion: async () => ({ ...version }), env: fake.env }}
			/>,
		);
		await screen.findByText(onPage(1));
		await watching(fake);
		expect(load).toHaveBeenCalledTimes(1);
		await act(async () => {
			fake.tick();
		});
		await waitFor(() => expect(load).toHaveBeenCalledTimes(2));
	});

	it("keeps the baseline when the first check fails: the next one compares to the payload's reading", async () => {
		const t = setup(false, true);
		await screen.findByText(onPage(1));
		await watching(t.fake);
		expect(t.loadVersion).not.toHaveBeenCalled();
		// The first poll fails: quiet, nothing refetched.
		await t.minute();
		expect(t.loadVersion).toHaveBeenCalledTimes(1);
		expect(t.load).toHaveBeenCalledTimes(1);
		expect(screen.queryByRole("alert")).toBeNull();
		// The server is back with the reading the page already holds: still nothing to refetch.
		t.server.failing = false;
		await t.minute();
		expect(t.loadVersion).toHaveBeenCalledTimes(2);
		expect(t.load).toHaveBeenCalledTimes(1);
		// And with a newer one: one refetch.
		t.land(reading({ claude: "t2" }));
		await t.minute();
		await waitFor(() => expect(t.load).toHaveBeenCalledTimes(2));
	});

	it("refetches what is being shown now: a refetch under an old window never replaces the new answer, and the next check asks for the new window", async () => {
		const fake = fakePollEnv();
		let generation = 1;
		let version: UsageVersion = reading({ claude: "t1" });
		const asked: WindowSelection[] = [];
		const held: (() => void)[] = [];
		const load = vi.fn(async (window: WindowSelection) => {
			asked.push(window);
			const answer = payload(generation, 0, { ...version });
			// The refetch of the 30-day window, once usage has landed, is slow.
			if (window === "30d" && generation === 2) {
				await new Promise<void>((resolve) => held.push(resolve));
			}
			return answer;
		});
		render(
			<App
				loadDay={neverLoadDay}
				save={noSave}
				load={load}
				live={{ loadVersion: async () => ({ ...version }), env: fake.env }}
			/>,
		);
		await screen.findByText(onPage(1));
		await watching(fake);
		generation = 2;
		version = reading({ claude: "t2" });
		await act(async () => {
			fake.tick();
		});
		await waitFor(() => expect(asked).toEqual(["30d", "30d"]));
		// The reader moves to 7 days while that refetch is still on its way.
		generation = 3;
		fireEvent.click(screen.getByRole("button", { name: "7 days" }));
		await screen.findByText(onPage(3));
		await act(async () => {
			held.map((release) => release());
		});
		expect(screen.getByText(onPage(3))).toBeTruthy();
		expect(screen.queryByText(onPage(2))).toBeNull();
		await watching(fake);
		expect(fake.scheduled()).toEqual([60_000]);
		// And the next landing is fetched for 7 days, not the 30 the page started on.
		generation = 4;
		version = reading({ claude: "t3" });
		await act(async () => {
			fake.tick();
		});
		await screen.findByText(onPage(4));
		expect(asked).toEqual(["30d", "30d", "7d", "7d"]);
	});

	it("runs one check at a time: a resume right after a tick refetches once", async () => {
		const t = await ready(setup());
		t.land(reading({ claude: "t2" }));
		let release: () => void = () => {};
		t.server.hold = new Promise<void>((resolve) => {
			release = resolve;
		});
		await act(async () => {
			t.fake.tick();
		});
		await act(async () => {
			t.fake.setHidden(true);
			t.fake.setHidden(false);
		});
		expect(t.loadVersion).toHaveBeenCalledTimes(1);
		await act(async () => {
			release();
		});
		await screen.findByText(onPage(2));
		expect(t.load).toHaveBeenCalledTimes(2);
		expect(t.loadVersion).toHaveBeenCalledTimes(1);
	});

	it("does not refetch for a check that resolves after the tab was hidden, and picks it up on return", async () => {
		const t = await ready(setup());
		t.land(reading({ claude: "t2" }));
		let release: () => void = () => {};
		t.server.hold = new Promise<void>((resolve) => {
			release = resolve;
		});
		await act(async () => {
			t.fake.tick();
		});
		await act(async () => {
			t.fake.setHidden(true);
		});
		await act(async () => {
			release();
		});
		expect(t.load).toHaveBeenCalledTimes(1);
		t.server.hold = undefined;
		await act(async () => {
			t.fake.setHidden(false);
		});
		await screen.findByText(onPage(2));
		expect(t.load).toHaveBeenCalledTimes(2);
	});

	it("does not refetch for a check that resolves after the page went away", async () => {
		const t = await ready(setup());
		t.land(reading({ claude: "t2" }));
		let release: () => void = () => {};
		t.server.hold = new Promise<void>((resolve) => {
			release = resolve;
		});
		await act(async () => {
			t.fake.tick();
		});
		t.view.unmount();
		await act(async () => {
			release();
		});
		expect(t.load).toHaveBeenCalledTimes(1);
	});

	it("does not ask again for the open day's list when a refresh changes a different day", async () => {
		window.history.replaceState(null, "", "/?day=2026-09-01");
		const asked: string[] = [];
		const t = await ready(
			setup(false, false, async (day) => {
				asked.push(day);
				return { day, total: 0, responses: [] };
			}),
		);
		await screen.findByText("No responses on this day.");
		expect(asked).toEqual(["2026-09-01"]);
		// The refresh lands, and the answer it brings changes the other day only.
		t.server.laterDayResponses = 4;
		t.land(reading({ claude: "t2" }));
		await t.minute();
		await screen.findByText(onPage(2));
		expect(t.load).toHaveBeenCalledTimes(2);
		expect(
			screen.getByRole("dialog", { name: "Usage on 2026-09-01" }),
		).toBeTruthy();
		expect(asked).toEqual(["2026-09-01"]);
	});
});

// A usage file that fails to read, or reads again, moves no source's newest usage, yet it changes
// what the page says about unreadable usage files (myusage-8z8). The check carries the counts so the
// page refetches then; the fake server below answers both routes from the same counts, as the
// real one does.
describe("App: live refresh of the unreadable-usage-files note", () => {
	const NEWEST = { opencode: "2026-03-15T11:00:00.000Z" };
	const NOTE =
		"1 of 2 usage files could not be read - see terminal for details.";
	const NOTE_PATTERN = /usage files could not be read/;

	function setupCounts(skipped: number, total: number) {
		const fake = fakePollEnv();
		const server = { skipped, total };
		const load = vi.fn(async () => ({
			...payload(1),
			skipped: { skipped: server.skipped, total: server.total },
			reading: reading({ ...NEWEST }, server.skipped, server.total),
		}));
		const loadVersion = vi.fn(async () =>
			reading({ ...NEWEST }, server.skipped, server.total),
		);
		render(
			<App
				loadDay={neverLoadDay}
				save={noSave}
				load={load}
				live={{ loadVersion, env: fake.env }}
			/>,
		);
		const minute = async () => {
			await act(async () => {
				fake.tick();
			});
		};
		return { fake, server, load, minute };
	}

	it("names a database that starts failing, though no source has newer usage", async () => {
		const t = setupCounts(0, 2);
		await screen.findByText("Updated just now");
		await watching(t.fake);
		expect(screen.queryByText(NOTE_PATTERN)).toBeNull();
		t.server.skipped = 1;
		await t.minute();
		await screen.findByText(NOTE);
		expect(t.load).toHaveBeenCalledTimes(2);
	});

	it("drops the note once the usage file reads again, though no source has newer usage", async () => {
		const t = setupCounts(1, 2);
		await screen.findByText(NOTE);
		await watching(t.fake);
		t.server.skipped = 0;
		await t.minute();
		await waitFor(() => expect(screen.queryByText(NOTE_PATTERN)).toBeNull());
		expect(t.load).toHaveBeenCalledTimes(2);
	});

	it("does not refetch while the counts stay the same", async () => {
		const t = setupCounts(1, 2);
		await screen.findByText(NOTE);
		await watching(t.fake);
		await t.minute();
		await t.minute();
		expect(t.load).toHaveBeenCalledTimes(1);
		expect(screen.getByText(NOTE)).toBeTruthy();
	});
});

describe("App: live refresh of what failed to draw (myusage-gow.55)", () => {
	// React reports each caught render error on console.error: each test expects that report only.
	const { caught } = holdCaughtErrorReports();

	/**
	 * The real loader over the wire, answering `answer(generation)` as JSON, so a figure of the wrong
	 * shape needs no cast. `generation` is read when the request is made, so a test turns it by hand.
	 */
	function wire(answer: (generation: number) => object) {
		const turn = { generation: 0 };
		const load = (window: WindowSelection) =>
			loadUsage(
				async () => new Response(JSON.stringify(answer(turn.generation))),
				window,
			);
		return { turn, load };
	}

	/** Lets one minute pass with usage landed, and waits for the refreshed answer to show. */
	async function refreshTo(
		fake: ReturnType<typeof fakePollEnv>,
		generation: number,
		turn: { generation: number },
		landed: () => void,
	) {
		turn.generation = generation;
		landed();
		await act(async () => {
			fake.tick();
		});
	}

	it("tries a section again on the refreshed answer without a reload, and shows the message again when a later answer is bad too", async () => {
		const fake = fakePollEnv();
		// skills is null in the first and third answers, well-formed in the second.
		const skills = [
			null,
			{
				reportingResponses: 1,
				bySkill: [
					{ skill: "pdf", invocations: 1, responses: 1, notionalCost: 0.5 },
				],
			},
			null,
		] as const;
		let version = reading({ claude: "t1" });
		const { turn, load } = wire((generation) => ({
			...payload(generation + 1, 0, { ...version }),
			skills: skills[generation],
		}));
		render(
			<App
				loadDay={neverLoadDay}
				save={noSave}
				load={load}
				live={{ loadVersion: async () => ({ ...version }), env: fake.env }}
			/>,
		);
		const message = () =>
			within(screen.getByRole("region", { name: "Skills" })).queryByRole(
				"alert",
			);
		await screen.findByText(onPage(1));
		await watching(fake);
		expect(message()).not.toBeNull();

		// Usage lands: the refreshed answer is a new object, with skills this time.
		await refreshTo(fake, 1, turn, () => {
			version = reading({ claude: "t2" });
		});
		await screen.findByText(onPage(2));
		expect(message()).toBeNull();
		expect(
			within(screen.getByRole("region", { name: "Skills" })).getByRole("table"),
		).toBeTruthy();

		await refreshTo(fake, 2, turn, () => {
			version = reading({ claude: "t3" });
		});
		await screen.findByText(onPage(3));
		expect(message()).not.toBeNull();
		expect(caught.length).toBeGreaterThan(0);
	});

	it("tries the whole page again on the refreshed answer when the first was bad outside any section", async () => {
		const fake = fakePollEnv();
		// The days are empty in the first answer: the page reads them before any section draws.
		let version = reading({ claude: "t1" });
		const { turn, load } = wire((generation) => ({
			...payload(generation + 1, 0, { ...version }),
			...(generation === 0 ? { days: {} } : {}),
		}));
		render(
			<App
				loadDay={neverLoadDay}
				save={noSave}
				load={load}
				live={{ loadVersion: async () => ({ ...version }), env: fake.env }}
			/>,
		);
		const alert = await screen.findByRole("alert");
		await watching(fake);
		expect(alert.textContent).toContain("This section could not be drawn.");
		expect(screen.getAllByRole("alert")).toHaveLength(1);
		expect(screen.queryByRole("navigation", { name: "Sections" })).toBeNull();

		await refreshTo(fake, 1, turn, () => {
			version = reading({ claude: "t2" });
		});
		await screen.findByText(onPage(2));
		expect(screen.queryByRole("alert")).toBeNull();
		expect(screen.getByRole("navigation", { name: "Sections" })).toBeTruthy();
		expect(caught.length).toBeGreaterThan(0);
	});
});

// A page left open past midnight (myusage-gow.59): the fixed windows end today, so when the local
// calendar day changes the next check refetches them though no usage landed. The fake server
// answers with days that end on the page's clock's day, so a page that merely re-renders its old
// answer shows the wrong day.
describe("App: a day change while the page is open", () => {
	// Pinned to a zone behind UTC, so a day taken from UTC dates instead of local ones disagrees with
	// the local calendar: 23:30 and 00:30 local fall on one UTC day, and a UTC key would not see
	// midnight pass. A runner that ignores TZ fails the guard instead of passing vacuously (same
	// guard as usage-window.test.ts).
	beforeEach(() => {
		vi.stubEnv("TZ", "America/New_York");
		// 1 July is summer time in New York: four hours behind UTC.
		expect(new Date(2026, 6, 1, 12).getTimezoneOffset()).toBe(240);
	});
	afterEach(() => {
		vi.unstubAllEnvs();
	});

	// Functions, not values: built inside each test, after beforeEach has set TZ.
	const late = () => new Date(2026, 8, 1, 23, 30, 0);
	const nextDay = () => new Date(2026, 8, 2, 0, 30, 0);
	const dayAfter = () => new Date(2026, 8, 3, 0, 30, 0);
	const sameDayLater = () => new Date(2026, 8, 2, 8, 30, 0);

	const localDay = (date: Date, back = 0) => {
		const d = new Date(
			date.getFullYear(),
			date.getMonth(),
			date.getDate() - back,
		);
		return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
	};

	/** A day with one priced response, so the Daily Cost chart draws rather than saying there is none. */
	const usedDay = (day: string) => ({
		...EMPTY_DAY,
		day,
		notionalCost: 1,
		tokens: 10,
		responses: 1,
		byModel: {
			"anthropic/m": {
				provider: "anthropic",
				model: "m",
				notionalCost: 1,
				tokens: 10,
				unpricedTokens: 0,
				responses: 1,
			},
		},
	});

	/** The two days that end on the clock's day, as the server answers a request made now. */
	function endingOn(date: Date): UsagePayload {
		return {
			...payload(1),
			days: [usedDay(localDay(date, 1)), usedDay(localDay(date))],
		};
	}

	/**
	 * `hold` is a request that stays in flight until the test lets it answer: the answer is the one for the
	 * clock's day when the request was sent, whatever the clock says when it lands.
	 */
	function open(search = "", hold?: Promise<void>) {
		window.history.replaceState(null, "", `/${search}`);
		const fake = fakePollEnv(false);
		const clock = { now: late() };
		const server = {
			loadFailing: false,
			hold,
			version: reading({ claude: "t1" }),
		};
		const load = vi.fn(
			async (_window: WindowSelection, _source: string | null) => {
				if (server.loadFailing) throw new Error("couldn't load usage data");
				const answer = {
					...endingOn(clock.now),
					reading: { ...server.version },
				};
				if (server.hold !== undefined) await server.hold;
				return answer;
			},
		);
		const loadVersion = vi.fn(async () => server.version);
		render(
			<App
				loadDay={neverLoadDay}
				save={noSave}
				load={load}
				now={() => clock.now}
				live={{ loadVersion, env: fake.env }}
			/>,
		);
		/** The clock moves to `to` and the poll timer fires. */
		const checkAt = async (to: Date) => {
			clock.now = to;
			await act(async () => {
				fake.tick();
			});
		};
		return { fake, clock, server, load, loadVersion, checkAt };
	}

	/** A promise the test settles by hand. */
	function deferred() {
		let release: () => void = () => {};
		const promise = new Promise<void>((resolve) => {
			release = resolve;
		});
		return { promise, release };
	}

	const chartSpan = (first: string, last: string) =>
		screen.findByRole("img", {
			name: new RegExp(`2 days from ${first} to ${last}\\.`),
		});

	it("refetches the same window and source at the first check after midnight, though nothing new landed, and the chart ends on the new day", async () => {
		const t = open("?window=7d&source=claude");
		await chartSpan("2026-08-31", "2026-09-01");
		await watching(t.fake);
		expect(t.load).toHaveBeenCalledTimes(1);
		await t.checkAt(nextDay());
		await chartSpan("2026-09-01", "2026-09-02");
		expect(t.load).toHaveBeenCalledTimes(2);
		expect(t.load.mock.calls[1]).toEqual(["7d", "claude"]);
		expect(screen.getByText("Updated just now")).toBeTruthy();
	});

	it("refetches once per day change: the next check the same day does not, a second midnight does again", async () => {
		const t = open();
		await chartSpan("2026-08-31", "2026-09-01");
		await watching(t.fake);
		await t.checkAt(nextDay());
		await chartSpan("2026-09-01", "2026-09-02");
		await t.checkAt(sameDayLater());
		await t.checkAt(sameDayLater());
		expect(t.load).toHaveBeenCalledTimes(2);
		await t.checkAt(dayAfter());
		await chartSpan("2026-09-02", "2026-09-03");
		expect(t.load).toHaveBeenCalledTimes(3);
	});

	it("does not refetch a custom range for a day change", async () => {
		const t = open("?window=custom&from=2026-08-25&to=2026-08-30");
		await screen.findByText(onPage(1));
		await watching(t.fake);
		const checksBefore = t.loadVersion.mock.calls.length;
		await t.checkAt(nextDay());
		await t.checkAt(dayAfter());
		// Both checks ran (so the page did look), and neither refetched.
		expect(t.loadVersion).toHaveBeenCalledTimes(checksBefore + 2);
		expect(t.load).toHaveBeenCalledTimes(1);
	});

	it("refetches once when a tab hidden across midnight is shown", async () => {
		const t = open();
		await chartSpan("2026-08-31", "2026-09-01");
		await watching(t.fake);
		t.fake.setHidden(true);
		await t.checkAt(nextDay());
		await t.checkAt(sameDayLater());
		expect(t.load).toHaveBeenCalledTimes(1);
		await act(async () => {
			t.fake.setHidden(false);
		});
		await chartSpan("2026-09-01", "2026-09-02");
		expect(t.load).toHaveBeenCalledTimes(2);
		await t.checkAt(sameDayLater());
		expect(t.load).toHaveBeenCalledTimes(2);
	});

	it("stays quiet when the check after midnight fails, and the next check still refetches", async () => {
		const t = open();
		await chartSpan("2026-08-31", "2026-09-01");
		await watching(t.fake);
		t.server.loadFailing = true;
		await t.checkAt(nextDay());
		await waitFor(() => expect(t.load).toHaveBeenCalledTimes(2));
		expect(screen.queryByRole("alert")).toBeNull();
		await chartSpan("2026-08-31", "2026-09-01");
		t.server.loadFailing = false;
		await t.checkAt(sameDayLater());
		await chartSpan("2026-09-01", "2026-09-02");
		expect(t.load).toHaveBeenCalledTimes(3);
	});

	it("refetches at the first check after midnight on the Today preset", async () => {
		const t = open("?window=today");
		await chartSpan("2026-08-31", "2026-09-01");
		await watching(t.fake);
		expect(t.load.mock.calls[0]).toEqual(["today", null]);
		await t.checkAt(nextDay());
		await chartSpan("2026-09-01", "2026-09-02");
		expect(t.load).toHaveBeenCalledTimes(2);
		expect(t.load.mock.calls[1]).toEqual(["today", null]);
	});

	it("refetches at the next check when the first load was asked before midnight and answered after it", async () => {
		const answer = deferred();
		const t = open("", answer.promise);
		await waitFor(() => expect(t.load).toHaveBeenCalledTimes(1));
		expect(t.load).toHaveBeenCalledTimes(1);
		// Midnight passes while the request is in flight; it answers with the day it was asked on.
		t.clock.now = nextDay();
		await act(async () => {
			answer.release();
		});
		await chartSpan("2026-08-31", "2026-09-01");
		await t.checkAt(nextDay());
		await chartSpan("2026-09-01", "2026-09-02");
		expect(t.load).toHaveBeenCalledTimes(2);
	});

	it("refetches at the next check when a refetch was asked before midnight and answered after it", async () => {
		const answer = deferred();
		const t = open();
		await chartSpan("2026-08-31", "2026-09-01");
		await watching(t.fake);
		// New usage lands, and the refetch it causes stays in flight past midnight.
		t.server.version = reading({ claude: "t2" });
		t.server.hold = answer.promise;
		await t.checkAt(late());
		expect(t.load).toHaveBeenCalledTimes(2);
		t.clock.now = nextDay();
		await act(async () => {
			answer.release();
		});
		await chartSpan("2026-08-31", "2026-09-01");
		t.server.hold = undefined;
		// Nothing newer landed: only the day moved on since the request was asked.
		await t.checkAt(nextDay());
		await chartSpan("2026-09-01", "2026-09-02");
		expect(t.load).toHaveBeenCalledTimes(3);
	});
});
