// @vitest-environment jsdom
// Live refresh on the page (myusage-gow.28): while the page is open it checks, every minute and
// only while the tab is visible, whether new usage landed; it refetches the full payload only
// when the check says something changed, and says how fresh what it shows is. The minute and the
// tab are a hand-turned PollEnv (see livePolling.fixtures.ts); the check and the data are fakes
// behind App's own props.
import { act, cleanup, render, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { UsagePayload } from "../usage-payload";
import type { UsageVersion } from "../usage-version";
import type { WindowSelection } from "../usage-window";
import { App } from "./App";
import { fakePollEnv } from "./lib/livePolling.fixtures";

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
 * A quiet window (two days, no usage) whose only mark is the number of databases it says were scanned, so a test can
 * tell which answer is on the page: "1 of 3 databases could not be read" is the third answer.
 */
function payload(generation: number): UsagePayload {
	return {
		days: [
			{ day: "2026-09-01", ...EMPTY_DAY },
			{ day: "2026-09-02", ...EMPTY_DAY },
		],
		previous: { notionalCost: 0, tokens: 0, responses: 0 },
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
		latency: { sources: [], byModel: [] },
		projects: [],
		sessions: [],
		breakdown: [],
		sources: ["claude", "codex"],
		planMonthlyPrice: null,
		skipped: { skipped: 1, total: generation },
	};
}
const onPage = (generation: number) =>
	`1 of ${generation} databases could not be read - see terminal for details.`;

const START = new Date(2026, 2, 15, 12, 0, 0);
const MINUTE = 60_000;

/** A page with a fake server behind it: `server.version` is what a check will see next. */
function setup(startHidden = false) {
	const fake = fakePollEnv(startHidden);
	const server = { version: { claude: "t1" } as UsageVersion, generation: 1 };
	const clock = { now: START };
	const loads: [WindowSelection, string | null][] = [];
	const load = vi.fn(async (window: WindowSelection, source: string | null) => {
		loads.push([window, source]);
		return payload(server.generation);
	});
	const loadVersion = vi.fn(async () => ({ ...server.version }));
	const view = render(
		<App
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
	return { fake, server, clock, load, loads, loadVersion, view, land, minute };
}

/** The page has taken in its first answer and had its baseline check. */
async function ready(t: ReturnType<typeof setup>, generation = 1) {
	await screen.findByText(onPage(generation));
	await act(async () => {});
	return t;
}

describe("App: live refresh", () => {
	it("says the usage was just updated once it has loaded", async () => {
		await ready(setup());
		expect(screen.getByText("Updated just now")).toBeTruthy();
	});

	it("says nothing about freshness while the first answer is still loading", () => {
		render(
			<App
				save={noSave}
				load={() => new Promise(() => {})}
				live={{
					loadVersion: async () => ({}),
					env: fakePollEnv().env,
				}}
			/>,
		);
		expect(screen.queryByText(/^Updated /)).toBeNull();
	});

	it("polls once a minute: an interval of 60 s is scheduled when the page is ready", async () => {
		const t = await ready(setup());
		expect(t.fake.scheduled()).toEqual([60_000]);
	});

	it("does not refetch the payload when the check finds nothing new, and the line ages", async () => {
		const t = await ready(setup());
		await t.minute();
		expect(t.loadVersion.mock.calls.length).toBeGreaterThan(1);
		expect(t.load).toHaveBeenCalledTimes(1);
		expect(screen.getByText("Updated 1 minute ago")).toBeTruthy();
		await t.minute();
		expect(t.load).toHaveBeenCalledTimes(1);
		expect(screen.getByText("Updated 2 minutes ago")).toBeTruthy();
	});

	it("refetches the full payload when usage landed, shows the new answer, and the line resets", async () => {
		const t = await ready(setup());
		await t.minute();
		t.land({ claude: "t2" });
		await t.minute();
		await screen.findByText(onPage(2));
		expect(t.load).toHaveBeenCalledTimes(2);
		expect(screen.queryByText(onPage(1))).toBeNull();
		expect(screen.getByText("Updated just now")).toBeTruthy();
	});

	it("treats a new source appearing as a change", async () => {
		const t = await ready(setup());
		t.land({ claude: "t1", codex: "t1" });
		await t.minute();
		await screen.findByText(onPage(2));
		expect(t.load).toHaveBeenCalledTimes(2);
	});

	it("compares the next check to the version it just refetched at, so a quiet minute after a change refetches nothing", async () => {
		const t = await ready(setup());
		t.land({ claude: "t2" });
		await t.minute();
		await screen.findByText(onPage(2));
		await t.minute();
		await t.minute();
		expect(t.load).toHaveBeenCalledTimes(2);
		expect(screen.getByText("Updated 2 minutes ago")).toBeTruthy();
	});

	it("refetches the window and source on show now, the same ones it loaded", async () => {
		window.history.replaceState(null, "", "/?window=7d&source=claude");
		const t = await ready(setup());
		expect(t.loads).toEqual([["7d", "claude"]]);
		t.land({ claude: "t2" });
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
		const load = vi.fn(async () => {
			const answer = payload(generation);
			if (generation > 1) {
				await new Promise<void>((resolve) => {
					release = resolve;
				});
			}
			return answer;
		});
		let version: UsageVersion = { claude: "t1" };
		render(
			<App
				save={noSave}
				load={load}
				live={{ loadVersion: async () => ({ ...version }), env: fake.env }}
			/>,
		);
		await screen.findByText(onPage(1));
		await act(async () => {});
		generation = 2;
		version = { claude: "t2" };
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

	it("stays quiet when a check fails: no error banner, the data stays, and the next minute tries again", async () => {
		const fake = fakePollEnv();
		let failing = false;
		const loadVersion = vi.fn(async (): Promise<UsageVersion> => {
			if (failing) throw new Error("server went away");
			return { claude: "t1" };
		});
		render(
			<App
				save={noSave}
				load={async () => payload(1)}
				live={{ loadVersion, env: fake.env }}
			/>,
		);
		await screen.findByText(onPage(1));
		await act(async () => {});
		failing = true;
		await act(async () => {
			fake.tick();
		});
		expect(screen.queryByRole("alert")).toBeNull();
		expect(screen.getByText(onPage(1))).toBeTruthy();
		failing = false;
		const before = loadVersion.mock.calls.length;
		await act(async () => {
			fake.tick();
		});
		expect(loadVersion.mock.calls.length).toBe(before + 1);
		expect(screen.queryByRole("alert")).toBeNull();
	});

	it("stays quiet when the refetch fails, keeps the old answer, and tries again next minute", async () => {
		const fake = fakePollEnv();
		let generation = 1;
		let failing = false;
		let version: UsageVersion = { claude: "t1" };
		const load = vi.fn(async () => {
			if (failing) throw new Error("couldn't load usage data (HTTP 500)");
			return payload(generation);
		});
		render(
			<App
				save={noSave}
				load={load}
				live={{ loadVersion: async () => ({ ...version }), env: fake.env }}
			/>,
		);
		await screen.findByText(onPage(1));
		await act(async () => {});
		generation = 2;
		version = { claude: "t2" };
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

	it("pauses while the tab is hidden: no check is scheduled, and nothing is fetched", async () => {
		const t = await ready(setup());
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
		t.land({ claude: "t2" });
		await act(async () => {
			t.fake.setHidden(false);
		});
		await screen.findByText(onPage(2));
		expect(t.load).toHaveBeenCalledTimes(2);
		expect(t.fake.scheduled()).toEqual([60_000]);
	});

	it("does not poll at all when the page is opened in a hidden tab, until it is shown", async () => {
		const t = await ready(setup(true));
		expect(t.fake.scheduled()).toEqual([]);
		await act(async () => {
			t.fake.setHidden(false);
		});
		expect(t.fake.scheduled()).toEqual([60_000]);
	});

	it("stops polling and drops its listener when the page goes away", async () => {
		const t = await ready(setup());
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
	});

	it("does not poll, and shows no freshness line, when no live check is given", async () => {
		render(<App save={noSave} load={async () => payload(1)} />);
		await screen.findByText(onPage(1));
		expect(screen.queryByText(/^Updated /)).toBeNull();
	});
});
