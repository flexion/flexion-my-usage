// @vitest-environment jsdom
import {
	act,
	cleanup,
	fireEvent,
	render,
	screen,
	waitFor,
	within,
} from "@testing-library/react";
import { StrictMode } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { DayResponses } from "../usage-day";
import type { DayBucket, SessionTotals, UsagePayload } from "../usage-payload";
import type { UsageVersion } from "../usage-version";
import type { UsageWindow, WindowSelection } from "../usage-window";
import { App } from "./App";
import { expectNoAxeViolations } from "./a11y.fixtures.js";
import { loadDayResponses, loadUsage } from "./api";
import { holdCaughtErrorReports } from "./caughtErrors.fixtures.js";
import { cacheLatency } from "./lib/latency.fixtures.js";
import { fakePollEnv } from "./lib/livePolling.fixtures";
import { evenCosts, monthDays } from "./lib/projection.fixtures.js";
import { neverLoadDay } from "./loadDay.fixtures.js";
import {
	PHONE,
	restoreScreenWidthAfterEach,
	setScreenWidth,
} from "./screenWidth.fixtures.js";
import { SECTION_IDS } from "./sections";

beforeEach(() => {
	window.history.replaceState(null, "", "/");
});
afterEach(cleanup);
restoreScreenWidthAfterEach();
// A section that throws on a fixture shaped wrong (a payload that kept one day's tool counts for
// several days, say) draws its "could not be drawn" message and the test of something else can
// still pass, even when a later answer redraws the card. React reports every error a boundary
// catches, so no test may see one unless it is among those that make a section fail on purpose,
// which hold the report back for themselves below.
const { caught: caughtOutsideTheBoundaryTests } = holdCaughtErrorReports();
afterEach(() => {
	expect(caughtOutsideTheBoundaryTests).toEqual([]);
});
// A failing test must not leave a drawer's reserved padding on the body for the next one.
afterEach(() => {
	document.body.style.paddingRight = "";
});

const noSave = () => {};

const PAYLOAD: UsagePayload = {
	days: [
		{
			day: "2026-09-01",
			byModel: {
				"p/alpha": {
					provider: "p",
					model: "alpha",
					notionalCost: 1.25,
					tokens: 400,
					unpricedTokens: 0,
					responses: 2,
				},
			},
			bySource: {},
			notionalCost: 1.25,
			tokens: 400,
			responses: 2,
			tokenBuckets: {
				input: 300,
				output: 100,
				reasoning: 0,
				cacheRead: 0,
				cacheWrite: 0,
			},
		},
		{
			day: "2026-09-02",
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
		},
	],
	toolDays: [
		{ day: "2026-09-01", toolReportingResponses: 0, toolUsingResponses: 0 },
		{ day: "2026-09-02", toolReportingResponses: 0, toolUsingResponses: 0 },
	],
	previous: { notionalCost: 1, tokens: 400, responses: 2 },
	previousByModel: [],
	rates: [],
	pricedTokens: [],
	efficiency: {
		responses: 2,
		input: 100,
		output: 240,
		reasoning: 60,
		reasoningReportedOutput: 240,
		reasoningReportedResponses: 2,
		cacheRead: 300,
		cacheWrite: 0,
		toolReportingResponses: 0,
		toolUsingResponses: 0,
		toolCalls: [],
	},
	skills: {
		reportingResponses: 2,
		bySkill: [
			{ skill: "pdf", invocations: 1, responses: 1, notionalCost: 0.5 },
		],
	},
	latency: {
		sources: [
			{ source: "claude", responses: 2, timed: 2 },
			{ source: "other", responses: 1, timed: 0 },
		],
		byModel: [
			{
				provider: "p",
				model: "alpha",
				responses: 2,
				p50: 2_500,
				p95: 3_800,
				p99: 3_970,
			},
		],
		overall: { responses: 2, p50: 2_500, p95: 3_800, p99: 3_970 },
		buckets: [0, 2, 0, 0, 0, 0, 0],
		byCacheBehavior: cacheLatency({
			hit: { responses: 2, p50: 2_500, p95: 3_800, p99: 3_970 },
		}),
	},
	projects: [
		{
			project: "/home/me/code/app",
			responses: 2,
			tokens: 400,
			notionalCost: 1.25,
		},
	],
	sessions: [
		{
			sessionId: "ses_main",
			source: "claude",
			project: "/home/me/code/app",
			start: new Date(2026, 8, 1, 9, 5).toISOString(),
			end: new Date(2026, 8, 1, 11, 42).toISOString(),
			responses: 2,
			tokens: 400,
			notionalCost: 1.25,
			models: [
				{
					provider: "p",
					model: "alpha",
					responses: 2,
					tokens: 400,
					unpricedTokens: 0,
					notionalCost: 1.25,
				},
			],
		},
	],
	sessionCount: 1,
	breakdown: [
		{
			day: "2026-09-01",
			source: "claude",
			provider: "p",
			model: "alpha",
			responses: 2,
			input: 100,
			output: 240,
			cacheRead: 300,
			cacheWrite: 0,
			reasoning: 60,
			notionalCost: 1.25,
			unpricedTokens: 0,
		},
	],
	sources: [],
	planMonthlyPrice: null,
	skipped: { skipped: 0, total: 1 },
	oldestDays: {},
	timeZone: "UTC",
	reading: { newest: {}, skipped: 0, total: 1 },
};

describe("App", () => {
	it("hands the Daily Cost chart the page's own today: a window ending on it leaves it out of the average", async () => {
		// PAYLOAD's two days are 2026-09-01 ($1.25) and 2026-09-02 (nothing).
		const averages = () =>
			screen.findByRole("list", { name: "Period averages" });
		render(
			<App
				loadDay={neverLoadDay}
				save={noSave}
				load={async () => PAYLOAD}
				now={() => new Date(2026, 8, 2, 12)}
			/>,
		);
		// Today is the second day: the average is the first day's alone.
		expect((await averages()).textContent).toContain(
			"This period avg $1.25/day",
		);
		cleanup();
		render(
			<App
				loadDay={neverLoadDay}
				save={noSave}
				load={async () => PAYLOAD}
				now={() => new Date(2026, 8, 3, 12)}
			/>,
		);
		// A day on, both days have completed: $1.25 over two.
		expect((await averages()).textContent).toContain(
			"This period avg $0.63/day",
		);
	}, 20_000);

	it("shows no Plan Value tile when no subscription price was given", async () => {
		render(
			<App loadDay={neverLoadDay} save={noSave} load={async () => PAYLOAD} />,
		);
		await screen.findByRole("region", { name: "Notional Cost" });
		expect(screen.queryByRole("region", { name: "Plan Value" })).toBeNull();
	});

	it("shows the window's cost as a multiple of the prorated plan price when one was given", async () => {
		// $1.25 over this payload's 2 days, against $5 a month: $5 x 2/30 = $0.33 of plan.
		render(
			<App
				loadDay={neverLoadDay}
				save={noSave}
				load={async () => ({ ...PAYLOAD, planMonthlyPrice: 5 })}
			/>,
		);
		const tile = await screen.findByRole("region", { name: "Plan Value" });
		expect(tile.textContent).toContain("3.8x");
		expect(tile.textContent).toContain("$0.33");
	});

	it("shows a loading skeleton until the data arrives, then the dashboard", async () => {
		let resolve: (payload: UsagePayload) => void = () => {};
		const pending = new Promise<UsagePayload>((r) => {
			resolve = r;
		});
		render(<App loadDay={neverLoadDay} save={noSave} load={() => pending} />);
		expect(screen.getByRole("heading", { name: "my-usage" })).toBeTruthy();
		expect(screen.getByLabelText("Loading usage")).toBeTruthy();

		resolve(PAYLOAD);
		const cost = await screen.findByRole("region", { name: "Notional Cost" });
		expect(cost.textContent).toContain("$1.25");
		expect(cost.textContent).toContain("Last 30 days");
		// $1.25 against $1.00 in the window before it, which is as long: this payload has two days.
		expect(cost.textContent).toContain("▲ 25% vs previous 2 days");
		expect(screen.queryByLabelText("Loading usage")).toBeNull();
		expect(screen.getByRole("heading", { name: "Daily Cost" })).toBeTruthy();
		expect(
			within(screen.getByRole("region", { name: "By model" })).getByRole(
				"table",
			).textContent,
		).toContain("alpha");
		// The model section's KPIs are this window's responses and tokens.
		const models = screen.getByRole("region", { name: "By model" });
		expect(
			within(models).getByRole("region", { name: "Responses in By model" })
				.textContent,
		).toBe("Responses2Last 30 days");
		expect(
			within(models).getByRole("region", { name: "Tokens" }).textContent,
		).toBe("Tokens400Last 30 days");
		// The distribution is fed this window's days: one day with a cost, $1.25.
		const distribution = screen.getByRole("region", {
			name: "Cost distribution by day",
		});
		expect(
			within(distribution).getByRole("list", { name: "Day figures" })
				.textContent,
		).toContain("Median day $1.25");
		expect(
			within(distribution).getByText(
				"1 day with a cost; days with none are left out.",
			),
		).toBeTruthy();
		// The projects table is fed this window's projects, shown by their last two segments.
		expect(
			within(screen.getByRole("region", { name: "Projects" })).getByRole(
				"table",
			).textContent,
		).toContain("code/app");
		// The sessions table is fed this window's sessions.
		const sessions = within(screen.getByRole("region", { name: "Sessions" }));
		expect(sessions.getByRole("table").textContent).toContain(
			"2026-09-01 09:05",
		);
		expect(sessions.getByRole("table").textContent).toContain("code/app");
		// Nothing skipped, so no callout.
		expect(screen.queryByRole("status")).toBeNull();
	});

	it("says in the Sessions note how many sessions the payload says the window had, beside the ten it lists", async () => {
		const listed = Array.from({ length: 10 }, (_, i) => ({
			...(PAYLOAD.sessions[0] as SessionTotals),
			sessionId: `ses_${i}`,
		}));
		render(
			<App
				loadDay={neverLoadDay}
				save={noSave}
				load={async () => ({
					...PAYLOAD,
					sessions: listed,
					sessionCount: 1_143,
				})}
			/>,
		);
		const sessions = await screen.findByRole("region", { name: "Sessions" });
		expect(sessions.textContent).toContain(
			"the 10 costliest of 1,143 sessions, counting only the responses inside the window",
		);
	});

	it("shows each model's change against the previous window in the By model table, from the payload's own per-model figures", async () => {
		// The same current days both times; only what alpha made before them differs.
		const withBefore = (cost: number): UsagePayload => ({
			...PAYLOAD,
			previousByModel: [
				{
					provider: "p",
					model: "alpha",
					notionalCost: cost,
					tokens: 400,
					responses: 2,
				},
			],
		});
		const badge = async (payload: UsagePayload) => {
			const view = render(
				<App loadDay={neverLoadDay} save={noSave} load={async () => payload} />,
			);
			const models = await screen.findByRole("region", { name: "By model" });
			const found = within(models).getByRole("img").getAttribute("aria-label");
			view.unmount();
			return found;
		};
		// alpha made $1.25 in this window: up 25% on $1.00, down 50% from $2.50, and new on nothing.
		expect(await badge(withBefore(1))).toBe(
			"up 25% versus the previous 2 days",
		);
		expect(await badge(withBefore(2.5))).toBe(
			"down 50% versus the previous 2 days",
		);
		expect(await badge(PAYLOAD)).toBe(
			"new, nothing before versus the previous 2 days",
		);
	});

	it("shows the rates the server priced a model with in its drawer, from the payload's own rate cards (myusage-gow.51)", async () => {
		const priced: UsagePayload = {
			...PAYLOAD,
			rates: [
				{
					provider: "p",
					model: "alpha",
					rates: {
						input: 3,
						output: 15,
						cacheRead: 0.3,
						cacheWrite: null,
						reasoning: null,
					},
					tableKey: "claude-sonnet-4-5",
					listPrice: false,
					overridden: false,
				},
			],
		};
		render(
			<App loadDay={neverLoadDay} save={noSave} load={async () => priced} />,
		);
		const models = await screen.findByRole("region", { name: "By model" });
		fireEvent.click(
			within(models).getByRole("button", {
				name: /^alpha, show model details/,
			}),
		);
		const table = within(screen.getByRole("dialog")).getByRole("table", {
			name: /^Rates for alpha,/,
		});
		expect(
			[...table.querySelectorAll("tbody tr")].map((tr) =>
				[...tr.querySelectorAll("th, td")].map((cell) => cell.textContent),
			),
		).toEqual([
			["Input", "$3.00"],
			["Cache read", "$0.30"],
			["Cache write", "none"],
			["Output", "$15.00"],
			["Reasoning", "billed as output"],
		]);
	});

	it("draws each model's cost mix from the payload's own rate cards and priced tokens, in the table and in the drawer (myusage-gow.52)", async () => {
		const mixed: UsagePayload = {
			...PAYLOAD,
			rates: [
				{
					provider: "p",
					model: "alpha",
					rates: {
						input: 3,
						output: 15,
						cacheRead: 0.3,
						cacheWrite: null,
						reasoning: null,
					},
					tableKey: "claude-sonnet-4-5",
					listPrice: false,
					overridden: false,
				},
			],
			// A million cache-read tokens ($0.30) and 100,000 output tokens ($1.50).
			pricedTokens: [
				{
					provider: "p",
					model: "alpha",
					input: 0,
					output: 100_000,
					reasoning: 0,
					cacheRead: 1_000_000,
					cacheWrite: 0,
				},
			],
		};
		render(
			<App loadDay={neverLoadDay} save={noSave} load={async () => mixed} />,
		);
		const models = await screen.findByRole("region", { name: "By model" });
		expect(
			within(models)
				.getByRole("img", { name: /^Cost by token type/ })
				.getAttribute("aria-label"),
		).toBe("Cost by token type: output 83.3%, cache read 16.7%");
		fireEvent.click(
			within(models).getByRole("button", {
				name: /^alpha, show model details/,
			}),
		);
		const list = within(screen.getByRole("dialog")).getByRole("list", {
			name: "Where the cost goes",
		});
		expect(
			within(list)
				.getAllByRole("listitem")
				.map((li) => li.textContent),
		).toEqual(["output$1.5083.3%", "cache read$0.3016.7%"]);
	});

	/** What each link's target must hold, so a link can't land on the wrong (or an empty) section. */
	const SECTION_CONTENT: Record<string, (target: HTMLElement) => unknown> = {
		overview: (t) => within(t).getByRole("region", { name: "Notional Cost" }),
		"daily-cost": (t) => within(t).getByRole("heading", { name: "Daily Cost" }),
		distribution: (t) =>
			within(t).getByRole("heading", { name: "Cost distribution by day" }),
		"by-model": (t) => within(t).getByRole("heading", { name: "By Model" }),
		"needs-pricing": (t) =>
			within(t).getByRole("heading", { name: "Needs pricing" }),
		projects: (t) => within(t).getByRole("heading", { name: "Projects" }),
		sessions: (t) => within(t).getByRole("heading", { name: "Sessions" }),
		efficiency: (t) => within(t).getByRole("heading", { name: "Efficiency" }),
		skills: (t) => within(t).getByRole("heading", { name: "Skills" }),
		latency: (t) =>
			within(t).getByRole("heading", { name: "Response latency" }),
		export: (t) => within(t).getByRole("heading", { name: "Export" }),
	};

	/** The nav's links, each with the element its href points at. */
	async function navTargets() {
		const nav = await screen.findByRole("navigation", { name: "Sections" });
		const links = within(nav).getAllByRole("link");
		return {
			nav,
			links,
			targets: links.map((link) => {
				const id = (link.getAttribute("href") ?? "").slice(1);
				return { id, target: document.getElementById(id) };
			}),
		};
	}

	it("puts a sticky nav over the page with a link to each of its sections", async () => {
		render(
			<App loadDay={neverLoadDay} save={noSave} load={async () => PAYLOAD} />,
		);
		const { nav, links, targets } = await navTargets();
		expect(links.map((link) => link.textContent)).toEqual([
			"Overview",
			"Daily cost",
			"Distribution",
			"By model",
			"Needs pricing",
			"Projects",
			"Sessions",
			"Efficiency",
			"Skills",
			"Response latency",
			"Export",
		]);
		expect(nav.style.position).toBe("sticky");
		// Each link lands on the section it is named for: swapping two ids, or putting one on an
		// empty element, leaves a link pointing at the wrong content.
		expect(targets.map(({ id }) => id)).toEqual(Object.keys(SECTION_CONTENT));
		for (const { id, target } of targets) {
			expect(target, `anchor ${id}`).not.toBeNull();
			expect(
				() => SECTION_CONTENT[id]?.(target as HTMLElement),
				id,
			).not.toThrow();
		}
	});

	it("keeps the anchors in the nav's order down the page", async () => {
		render(
			<App loadDay={neverLoadDay} save={noSave} load={async () => PAYLOAD} />,
		);
		const { targets } = await navTargets();
		for (let i = 1; i < targets.length; i++) {
			const before = targets[i - 1]?.target as HTMLElement;
			const after = targets[i]?.target as HTMLElement;
			expect(
				before.compareDocumentPosition(after) &
					Node.DOCUMENT_POSITION_FOLLOWING,
				`${targets[i]?.id} comes after ${targets[i - 1]?.id}`,
			).toBeTruthy();
		}
	});

	it("gives every anchor the same scroll margin, so each lands below the bar", async () => {
		render(
			<App loadDay={neverLoadDay} save={noSave} load={async () => PAYLOAD} />,
		);
		const { targets } = await navTargets();
		const margins = targets.map(
			({ target }) => (target as HTMLElement).style.scrollMarginTop,
		);
		expect(margins[0]).not.toBe("");
		expect(new Set(margins).size).toBe(1);
	});

	it("has no section nav while the data is loading or after it fails", async () => {
		const { unmount } = render(
			<App
				loadDay={neverLoadDay}
				save={noSave}
				load={() => new Promise(() => {})}
			/>,
		);
		expect(screen.queryByRole("navigation", { name: "Sections" })).toBeNull();
		unmount();
		render(
			<App
				loadDay={neverLoadDay}
				save={noSave}
				load={async () => {
					throw new Error("down");
				}}
			/>,
		);
		await screen.findByRole("alert");
		expect(screen.queryByRole("navigation", { name: "Sections" })).toBeNull();
	});

	/** Records what the page is asked to bring into view, and whether the nav was there then. */
	async function withScrollRecorder(
		run: (scrolled: string[]) => Promise<void>,
	) {
		const scrolled: string[] = [];
		const original = Element.prototype.scrollIntoView;
		Element.prototype.scrollIntoView = function (this: Element) {
			const nav = document.querySelector('nav[aria-label="Sections"]');
			scrolled.push(`${this.id}${nav ? "" : " (before the nav)"}`);
		};
		try {
			await run(scrolled);
		} finally {
			Element.prototype.scrollIntoView = original;
		}
	}

	it("opens at the section a #hash names, once the data and the nav are on the page", async () => {
		await withScrollRecorder(async (scrolled) => {
			window.history.replaceState(null, "", "/#by-model");
			let resolve: (payload: UsagePayload) => void = () => {};
			render(
				<App
					loadDay={neverLoadDay}
					save={noSave}
					load={() =>
						new Promise<UsagePayload>((r) => {
							resolve = r;
						})
					}
				/>,
			);
			// Nothing to scroll to yet, so the browser's own attempt at load found nothing.
			expect(scrolled).toEqual([]);
			resolve(PAYLOAD);
			await screen.findByRole("region", { name: "By model" });
			await waitFor(() => expect(scrolled).toEqual(["by-model"]));
			// The element it scrolled to is the By model section, not just any element with that id.
			expect(
				document.getElementById("by-model")?.getAttribute("aria-label"),
			).toBe("By model");
		});
	});

	it("still opens at the #hash when the first load failed and another window then loads", async () => {
		await withScrollRecorder(async (scrolled) => {
			window.history.replaceState(null, "", "/?window=7d#efficiency");
			const load = (window: WindowSelection) =>
				window === "7d"
					? Promise.reject(new Error("down"))
					: Promise.resolve(payloadFor(window, costFor(window)));
			render(<App loadDay={neverLoadDay} save={noSave} load={load} />);
			await screen.findByRole("alert");
			// The failed state is not "ready", so it must not use up the one scroll to the hash.
			expect(scrolled).toEqual([]);
			fireEvent.click(screen.getByRole("button", { name: "90 days" }));
			await kpiCost("$90.00");
			await waitFor(() => expect(scrolled).toEqual(["efficiency"]));
		});
	});

	it("shows the window's efficiency: cache hit rate, averages per response, reasoning share", async () => {
		render(
			<App loadDay={neverLoadDay} save={noSave} load={async () => PAYLOAD} />,
		);
		const section = await screen.findByRole("region", { name: "Efficiency" });
		expect(
			within(section).getByRole("heading", { name: "Efficiency" }),
		).toBeTruthy();
		expect(within(section).getByText("75.0%")).toBeTruthy();
		expect(within(section).getByText("20.0%")).toBeTruthy();
	});

	it("shows how often responses called a tool, and which tools", async () => {
		render(
			<App
				loadDay={neverLoadDay}
				save={noSave}
				load={async () => ({
					...PAYLOAD,
					efficiency: {
						...PAYLOAD.efficiency,
						toolReportingResponses: 2,
						toolUsingResponses: 1,
						toolCalls: [{ tool: "Read", calls: 4 }],
					},
				})}
			/>,
		);
		const section = await screen.findByRole("region", { name: "Efficiency" });
		const rate = within(section).getByRole("region", { name: "Tool-use rate" });
		expect(within(rate).getByText("50.0%")).toBeTruthy();
		expect(
			within(within(section).getByRole("region", { name: "Top tools" }))
				.getAllByRole("listitem")
				.map((item) => item.textContent),
		).toEqual(["Read4"]);
	});

	it("says so, rather than showing zeros, when the window has no responses", async () => {
		render(
			<App
				loadDay={neverLoadDay}
				save={noSave}
				load={async () => ({
					...PAYLOAD,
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
				})}
			/>,
		);
		const section = await screen.findByRole("region", { name: "Efficiency" });
		expect(section.textContent).toContain("No responses in this window");
		expect(within(section).queryByText("0.0%")).toBeNull();
	});

	it("lists each skill that ran with its invocations, responses and cost, and how much of the window ran inside one", async () => {
		render(
			<App loadDay={neverLoadDay} save={noSave} load={async () => PAYLOAD} />,
		);
		const section = await screen.findByRole("region", { name: "Skills" });
		expect(
			within(section)
				.getAllByRole("row")
				.map((row) => row.textContent),
		).toEqual(["SkillInvocationsResponsesNotional cost", "pdf11$0.50"]);
		expect(section.textContent).toContain("1 of 2 responses (50.0%)");
	});

	it("says the skill share is over only the responses from sources that record skills, for the window shown", async () => {
		render(
			<App
				loadDay={neverLoadDay}
				save={noSave}
				load={async () => ({
					...PAYLOAD,
					efficiency: { ...PAYLOAD.efficiency, responses: 5 },
				})}
			/>,
		);
		const section = await screen.findByRole("region", { name: "Skills" });
		expect(section.textContent).toContain("Last 30 days:");
		expect(section.textContent).toContain(
			"Only 2 of this window's 5 responses",
		);
	});

	it("shows each model's p50, p95 and p99 response time, and which sources reported one", async () => {
		render(
			<App loadDay={neverLoadDay} save={noSave} load={async () => PAYLOAD} />,
		);
		const section = await screen.findByRole("region", {
			name: "Response latency",
		});
		expect(
			within(
				within(section).getByRole("table", {
					name: "Response latency by model",
				}),
			)
				.getAllByRole("row")
				.map((row) => row.textContent),
		).toEqual(["ModelResponsesp50p95p99", "alpha22.5 s3.8 s4.0 s"]);
		expect(section.textContent).toContain("Claude Code: 2 of 2 responses");
		expect(section.textContent).toContain("other: not reported");
	});

	it("lists a model with no published price and its tokens, and says its cost is not counted", async () => {
		render(
			<App
				loadDay={neverLoadDay}
				save={noSave}
				load={async () => ({
					...PAYLOAD,
					days: [
						{
							...(PAYLOAD.days[0] as DayBucket),
							byModel: {
								"p\u0000alpha": {
									provider: "p",
									model: "alpha",
									notionalCost: 1.25,
									tokens: 400,
									unpricedTokens: 0,
									responses: 1,
								},
								"gw\u0000mystery": {
									provider: "gw",
									model: "mystery",
									notionalCost: 0,
									tokens: 2_500,
									unpricedTokens: 2_500,
									responses: 1,
								},
							},
						},
					],
				})}
			/>,
		);
		const section = await screen.findByRole("region", {
			name: "Needs pricing",
		});
		expect(section.textContent).toContain("cost is not counted");
		const rows = within(section).getAllByRole("row").slice(1);
		expect(rows.map((row) => row.textContent)).toEqual([
			expect.stringContaining("mystery"),
		]);
		expect(rows[0]?.textContent).toContain("gw/mystery");
		expect(rows[0]?.textContent).toContain("2.5k");
	});

	it("says every model has a price when none lacks one", async () => {
		render(
			<App loadDay={neverLoadDay} save={noSave} load={async () => PAYLOAD} />,
		);
		const section = await screen.findByRole("region", {
			name: "Needs pricing",
		});
		expect(section.textContent).toContain(
			"Every model in this window has a published price.",
		);
	});

	it.each([
		[
			5,
			12345,
			"5 of 12,345 usage files could not be read - see terminal for details.",
		],
		[
			1234,
			12345,
			"1,234 of 12,345 usage files could not be read - see terminal for details.",
		],
		[
			1,
			12345,
			"1 of 12,345 usage files could not be read - see terminal for details.",
		],
		[1, 1, "1 of 1 usage file could not be read - see terminal for details."],
	])(
		"names %i of %i skipped usage files on the page itself",
		async (skipped, total, note) => {
			render(
				<App
					loadDay={neverLoadDay}
					save={noSave}
					load={async () => ({ ...PAYLOAD, skipped: { skipped, total } })}
				/>,
			);
			expect((await screen.findByRole("status")).textContent).toBe(note);
		},
	);

	describe("one drawer at a time, a day's or a session's", () => {
		const reserved = "min(26rem, 60vw)";
		const dialogNames = () =>
			screen.queryAllByRole("dialog").map((d) => d.getAttribute("aria-label"));
		const DAY_DIALOG = "Usage on 2026-09-01";
		const SESSION_DIALOG = "Session ses_main";

		const renderApp = async (
			load: (w: WindowSelection) => Promise<UsagePayload> = async () => PAYLOAD,
			strict = false,
		) => {
			const app = <App loadDay={neverLoadDay} save={noSave} load={load} />;
			const view = render(strict ? <StrictMode>{app}</StrictMode> : app);
			await screen.findByRole("region", { name: "Notional Cost" });
			return view;
		};
		const jumpTo = (value: string) => {
			const input = screen.getByLabelText("Jump to day") as HTMLInputElement;
			input.focus();
			fireEvent.change(input, { target: { value } });
			return input;
		};
		const sessionButton = (
			name = "2026-09-01 09:05, Claude Code, code/app, show session details",
		) =>
			within(
				within(screen.getByRole("region", { name: "Sessions" })).getByRole(
					"table",
				),
			).getByRole("button", { name });
		const openSession = (name?: string) => {
			const opener = sessionButton(name);
			opener.focus();
			fireEvent.click(opener);
			return opener;
		};
		const barShapes = (container: HTMLElement) => [
			...container.querySelectorAll(".recharts-bar-rectangle"),
		];
		const close = (name: string) =>
			fireEvent.click(
				within(screen.getByRole("dialog", { name })).getByRole("button", {
					name: "Close",
				}),
			);

		it("a day drawer reserves its width beside the page, so the window picker stays reachable", async () => {
			await renderApp();
			const input = jumpTo("2026-09-01");
			expect(dialogNames()).toEqual([DAY_DIALOG]);
			expect(document.body.style.paddingRight).toBe(reserved);
			// Typing into the input must not lose focus to the drawer.
			expect(document.activeElement).toBe(input);
			fireEvent.keyDown(document, { key: "Escape" });
			expect(dialogNames()).toEqual([]);
			expect(document.body.style.paddingRight).toBe("");
		});

		it("on a phone the drawers are the screen's width and the page keeps its own padding, one at a time", async () => {
			setScreenWidth(PHONE);
			await renderApp();
			jumpTo("2026-09-01");
			expect(screen.getByRole("dialog", { name: DAY_DIALOG }).style.width).toBe(
				"100vw",
			);
			expect(document.body.style.paddingRight).toBe("");
			openSession();
			expect(dialogNames()).toEqual([SESSION_DIALOG]);
			expect(
				screen.getByRole("dialog", { name: SESSION_DIALOG }).style.width,
			).toBe("100vw");
			expect(document.body.style.paddingRight).toBe("");
			fireEvent.keyDown(document, { key: "Escape" });
			expect(dialogNames()).toEqual([]);
			expect(document.body.style.paddingRight).toBe("");
		});

		it("opening a session over a day closes the day, so only the session drawer is there, with the page's padding still reserved", async () => {
			await renderApp();
			jumpTo("2026-09-01");
			expect(dialogNames()).toEqual([DAY_DIALOG]);
			openSession();
			expect(dialogNames()).toEqual([SESSION_DIALOG]);
			expect(document.body.style.paddingRight).toBe(reserved);
			// Focus went into the drawer that is left, not back to the day's opener.
			expect(document.activeElement).toBe(
				within(screen.getByRole("dialog")).getByRole("button", {
					name: "Close",
				}),
			);
		});

		it("opening a day from Jump to day over a session closes the session, so only the day drawer is there", async () => {
			await renderApp();
			openSession();
			expect(dialogNames()).toEqual([SESSION_DIALOG]);
			jumpTo("2026-09-01");
			expect(dialogNames()).toEqual([DAY_DIALOG]);
			expect(document.body.style.paddingRight).toBe(reserved);
			expect(sessionButton().getAttribute("aria-expanded")).toBe("false");
		});

		it("opening a day from a bar over a session closes the session, so only the day drawer is there", async () => {
			const { container } = await renderApp();
			openSession();
			fireEvent.click(barShapes(container)[0] as Element);
			expect(dialogNames()).toEqual([DAY_DIALOG]);
			expect(document.body.style.paddingRight).toBe(reserved);
			expect(
				within(screen.getByRole("dialog")).getByRole("button", {
					name: "Close",
				}),
			).toBe(document.activeElement);
		});

		it("one Escape closes the only drawer and releases the padding, whichever opened last", async () => {
			await renderApp();
			jumpTo("2026-09-01");
			openSession();
			fireEvent.keyDown(document, { key: "Escape" });
			expect(dialogNames()).toEqual([]);
			expect(document.body.style.paddingRight).toBe("");
			jumpTo("2026-09-02");
			expect(dialogNames()).toEqual(["Usage on 2026-09-02"]);
			openSession();
			jumpTo("2026-09-01");
			expect(dialogNames()).toEqual([DAY_DIALOG]);
			fireEvent.keyDown(document, { key: "Escape" });
			expect(dialogNames()).toEqual([]);
			expect(document.body.style.paddingRight).toBe("");
		});

		it("the Close button closes the only drawer and releases the padding, whichever opened last", async () => {
			await renderApp();
			jumpTo("2026-09-01");
			openSession();
			close(SESSION_DIALOG);
			expect(dialogNames()).toEqual([]);
			expect(document.body.style.paddingRight).toBe("");
			openSession();
			jumpTo("2026-09-01");
			close(DAY_DIALOG);
			expect(dialogNames()).toEqual([]);
			expect(document.body.style.paddingRight).toBe("");
		});

		it("puts back the padding the page had before the first drawer, not the drawer's own", async () => {
			document.body.style.paddingRight = "3px";
			await renderApp();
			jumpTo("2026-09-01");
			openSession();
			jumpTo("2026-09-01");
			expect(document.body.style.paddingRight).toBe(reserved);
			fireEvent.keyDown(document, { key: "Escape" });
			expect(document.body.style.paddingRight).toBe("3px");
		});

		it("picking another session row with the session drawer open shows that session, still visible", async () => {
			const second = {
				...(PAYLOAD.sessions[0] as SessionTotals),
				sessionId: "ses_other",
				start: new Date(2026, 8, 2, 10, 30).toISOString(),
				end: new Date(2026, 8, 2, 10, 30).toISOString(),
			};
			await renderApp(async () => ({
				...PAYLOAD,
				sessions: [...PAYLOAD.sessions, second],
				sessionCount: PAYLOAD.sessionCount + 1,
			}));
			openSession();
			expect(dialogNames()).toEqual([SESSION_DIALOG]);
			openSession(
				"2026-09-02 10:30, Claude Code, code/app, show session details",
			);
			expect(dialogNames()).toEqual(["Session ses_other"]);
			expect(document.body.style.paddingRight).toBe(reserved);
			fireEvent.keyDown(document, { key: "Escape" });
			expect(dialogNames()).toEqual([]);
			expect(document.body.style.paddingRight).toBe("");
		});

		it("picking another day with the day drawer open shows that day, still visible", async () => {
			await renderApp();
			jumpTo("2026-09-01");
			jumpTo("2026-09-02");
			expect(dialogNames()).toEqual(["Usage on 2026-09-02"]);
			expect(document.body.style.paddingRight).toBe(reserved);
			fireEvent.keyDown(document, { key: "Escape" });
			expect(dialogNames()).toEqual([]);
			expect(document.body.style.paddingRight).toBe("");
		});

		it("an open session drawer goes away, with its padding, when another window is picked", async () => {
			const load = async (window: WindowSelection) => ({
				...payloadFor(window, costFor(window)),
				sessions: PAYLOAD.sessions,
			});
			await renderApp(load);
			openSession();
			expect(dialogNames()).toEqual([SESSION_DIALOG]);
			expect(document.body.style.paddingRight).toBe(reserved);
			fireEvent.click(screen.getByRole("button", { name: "7 days" }));
			await kpiCost("$7.00");
			expect(dialogNames()).toEqual([]);
			expect(document.body.style.paddingRight).toBe("");
		});

		it("an open day drawer stays open when the window picked still holds its day", async () => {
			await renderApp(async (window) => payloadFor(window, costFor(window)));
			jumpTo("2026-09-01");
			expect(document.body.style.paddingRight).toBe(reserved);
			fireEvent.click(screen.getByRole("button", { name: "7 days" }));
			await kpiCost("$7.00");
			expect(dialogNames()).toEqual([DAY_DIALOG]);
			expect(document.body.style.paddingRight).toBe(reserved);
			expect(new URLSearchParams(window.location.search).get("day")).toBe(
				"2026-09-01",
			);
		});

		it("an open day drawer goes away, with its padding and its place in the address, when the window picked does not hold its day", async () => {
			await renderApp(async (selection) => {
				const payload = payloadFor(selection, costFor(selection));
				return selection === "7d"
					? {
							...payload,
							days: payload.days.map((d) => ({ ...d, day: "2026-09-02" })),
						}
					: payload;
			});
			jumpTo("2026-09-01");
			expect(document.body.style.paddingRight).toBe(reserved);
			fireEvent.click(screen.getByRole("button", { name: "7 days" }));
			await kpiCost("$7.00");
			expect(dialogNames()).toEqual([]);
			expect(document.body.style.paddingRight).toBe("");
			expect(window.location.search).toBe("?window=7d");
		});

		// 7 days holds only 2026-09-02, every other window only 2026-09-01.
		const onlyDay = (selection: WindowSelection) => {
			const payload = payloadFor(selection, costFor(selection));
			return {
				...payload,
				days: payload.days.map((d) => ({
					...d,
					day: selection === "7d" ? "2026-09-02" : "2026-09-01",
				})),
			};
		};

		it("Back from a window that lacks the open day lands on the day's entry with its drawer open, and Forward leaves it out", async () => {
			await renderApp(async (selection) => onlyDay(selection));
			jumpTo("2026-09-01");
			expect(window.location.search).toBe("?day=2026-09-01");
			fireEvent.click(screen.getByRole("button", { name: "7 days" }));
			await kpiCost("$7.00");
			expect(dialogNames()).toEqual([]);
			expect(window.location.search).toBe("?window=7d");

			await act(async () => {
				window.history.back();
			});
			await kpiCost("$30.00");
			expect(window.location.search).toBe("?day=2026-09-01");
			expect(dialogNames()).toEqual([DAY_DIALOG]);

			await act(async () => {
				window.history.forward();
			});
			await kpiCost("$7.00");
			expect(window.location.search).toBe("?window=7d");
			expect(dialogNames()).toEqual([]);
		});

		it("Back to a window that has the day, from one that lacks it, keeps the day in the entry", async () => {
			window.history.replaceState(null, "", "/?window=7d");
			await renderApp(async (selection) => onlyDay(selection));
			jumpTo("2026-09-02");
			expect(window.location.search).toBe("?window=7d&day=2026-09-02");
			fireEvent.click(screen.getByRole("button", { name: "30 days" }));
			await kpiCost("$30.00");
			expect(dialogNames()).toEqual([]);

			await act(async () => {
				window.history.back();
			});
			await kpiCost("$7.00");
			expect(window.location.search).toBe("?window=7d&day=2026-09-02");
			expect(dialogNames()).toEqual(["Usage on 2026-09-02"]);
		});

		it("returns focus to the opener under StrictMode, which runs each effect twice, and still restores the padding", async () => {
			await renderApp(async () => PAYLOAD, true);
			const opener = openSession();
			expect(dialogNames()).toEqual([SESSION_DIALOG]);
			expect(document.body.style.paddingRight).toBe(reserved);
			close(SESSION_DIALOG);
			expect(document.activeElement).toBe(opener);
			expect(document.body.style.paddingRight).toBe("");
			fireEvent.click(opener);
			fireEvent.keyDown(document, { key: "Escape" });
			expect(document.activeElement).toBe(opener);
			expect(document.body.style.paddingRight).toBe("");
		});
	});

	it("downloads the window's usage as a CSV when Download CSV is clicked, named for the window and its days", async () => {
		const saved: { filename: string; text: string }[] = [];
		render(
			<App
				loadDay={neverLoadDay}
				save={(filename, text) => saved.push({ filename, text })}
				load={async () => PAYLOAD}
			/>,
		);
		const exportSection = await screen.findByRole("region", { name: "Export" });
		expect(exportSection.textContent).toContain(
			"Last 30 days: one row per day",
		);
		fireEvent.click(
			within(exportSection).getByRole("button", { name: "Download CSV" }),
		);
		expect(saved).toEqual([
			{
				filename: "my-usage-30d-2026-09-01-to-2026-09-02.csv",
				text:
					"date,source,provider,model,responses,input_tokens,output_tokens,cache_read_tokens,cache_write_tokens,reasoning_tokens,notional_cost_usd,unpriced_tokens\r\n" +
					"2026-09-01,claude,p,alpha,2,100,240,300,0,60,1.250000,0\r\n",
			},
		]);
	});

	it("downloads the window's usage by project folder when Download projects CSV is clicked", async () => {
		const saved: { filename: string; text: string }[] = [];
		render(
			<App
				loadDay={neverLoadDay}
				save={(filename, text) => saved.push({ filename, text })}
				load={async () => PAYLOAD}
			/>,
		);
		const exportSection = await screen.findByRole("region", { name: "Export" });
		fireEvent.click(
			within(exportSection).getByRole("button", {
				name: "Download projects CSV",
			}),
		);
		expect(saved).toEqual([
			{
				filename: "my-usage-30d-2026-09-01-to-2026-09-02-by-project.csv",
				text:
					"project,path,responses,tokens,notional_cost_usd\r\n" +
					"code/app,/home/me/code/app,2,400,1.250000\r\n" +
					"TOTAL,,2,400,1.250000\r\n",
			},
		]);
	});

	it("exports the window that is picked: its rows and a filename naming it, not the window the page opened on", async () => {
		const saved: { filename: string; text: string }[] = [];
		const load = async (window: WindowSelection) => ({
			...PAYLOAD,
			breakdown: [
				{
					...(PAYLOAD.breakdown[0] as UsagePayload["breakdown"][number]),
					model: `m-${window}`,
				},
			],
		});
		render(
			<App
				loadDay={neverLoadDay}
				save={(filename, text) => saved.push({ filename, text })}
				load={load}
			/>,
		);
		fireEvent.click(screen.getByRole("button", { name: "7 days" }));
		await waitFor(() =>
			expect(screen.getByRole("button", { name: "Download CSV" })).toBeTruthy(),
		);
		fireEvent.click(screen.getByRole("button", { name: "Download CSV" }));
		expect(saved).toHaveLength(1);
		expect(saved[0]?.filename).toMatch(/^my-usage-7d-/);
		expect(saved[0]?.text).toContain(",m-7d,");
		expect(saved[0]?.text).not.toContain(",m-30d,");
	});

	it("exports Last month under a filename naming the month's first and last day", async () => {
		window.history.replaceState(null, "", "/?window=last-month");
		const saved: { filename: string; text: string }[] = [];
		const february = (day: string): UsagePayload["days"][number] => ({
			...(PAYLOAD.days[0] as UsagePayload["days"][number]),
			day,
		});
		const load = async () => ({
			...PAYLOAD,
			days: [february("2026-02-01"), february("2026-02-28")],
		});
		render(
			<App
				loadDay={neverLoadDay}
				save={(filename, text) => saved.push({ filename, text })}
				load={load}
			/>,
		);
		fireEvent.click(
			await screen.findByRole("button", { name: "Download CSV" }),
		);
		expect(saved.map((file) => file.filename)).toEqual([
			"my-usage-last-month-2026-02-01-to-2026-02-28.csv",
		]);
	});

	it("a failed load shows the error and a hint instead of the dashboard", async () => {
		render(
			<App
				loadDay={neverLoadDay}
				save={noSave}
				load={() => Promise.reject(new Error("couldn't load (HTTP 500)"))}
			/>,
		);
		expect((await screen.findByRole("alert")).textContent).toBe(
			"couldn't load (HTTP 500) - is the my-usage process still running?",
		);
		expect(screen.queryByLabelText("Loading usage")).toBeNull();
	});

	describe("a section that fails to draw", () => {
		/** React reports every caught render error on console.error: each test expects that report, and no other call. */
		const { caught } = holdCaughtErrorReports();

		const WELL_FORMED_SKILLS = {
			reportingResponses: 2,
			bySkill: [
				{ skill: "pdf", invocations: 1, responses: 1, notionalCost: 0.5 },
			],
		};

		/**
		 * The real loader over a fetch whose answer, as JSON on the wire, is `answer(window)`: a raw
		 * object, so a figure of the wrong shape needs no cast.
		 */
		const overTheWire =
			(answer: (window: WindowSelection) => object) =>
			(selection: WindowSelection) =>
				loadUsage(
					async () => new Response(JSON.stringify(answer(selection))),
					selection,
				);

		/** An answer whose skills is null where `bad` says so, and well-formed (with a skill) elsewhere. */
		const skillsNullWhen =
			(bad: (window: WindowSelection) => boolean) =>
			(window: WindowSelection) => ({
				...payloadFor(window, costFor(window)),
				skills: bad(window) ? null : WELL_FORMED_SKILLS,
			});

		const skillsCard = () => screen.getByRole("region", { name: "Skills" });
		const MESSAGE = "This section could not be drawn.";

		/** The anchor ids of the cards showing a message, in page order. */
		const alertedSections = () =>
			screen.getAllByRole("alert").map((alert) => alert.closest("section")?.id);

		/** The header and the pickers are drawn, and every section has its anchor, message or not. */
		function expectPageKept() {
			expect(screen.getByRole("heading", { name: "my-usage" })).toBeTruthy();
			expect(screen.getByRole("group", { name: "Time window" })).toBeTruthy();
			for (const id of Object.values(SECTION_IDS)) {
				expect(document.getElementById(id), `anchor ${id}`).not.toBeNull();
			}
		}

		it("shows a message in the Skills card when skills is null, and draws the other ten sections", async () => {
			render(
				<App
					loadDay={neverLoadDay}
					save={noSave}
					load={overTheWire(skillsNullWhen(() => true))}
				/>,
			);
			await kpiCost("$30.00");
			const { targets } = await navTargets();
			expect(targets).toHaveLength(11);
			for (const { id, target } of targets) {
				expect(target).not.toBeNull();
				if (id === "skills") continue;
				SECTION_CONTENT[id]?.(target as HTMLElement);
			}
			const alert = within(skillsCard()).getByRole("alert");
			expect(alert.textContent).toContain(MESSAGE);
			expect(alert.textContent).toMatch(/null/);
			expect(alert.textContent).toContain(
				"The rest of the page is unaffected.",
			);
			// Only the Skills section failed.
			expect(screen.getAllByRole("alert")).toHaveLength(1);
			expect(caught.length).toBeGreaterThan(0);
		});

		it("keeps the header, the pickers and the section nav working, with a link to every section and the Skills link landing on its card", async () => {
			render(
				<App
					loadDay={neverLoadDay}
					save={noSave}
					load={overTheWire(skillsNullWhen((w) => w === "30d"))}
				/>,
			);
			await kpiCost("$30.00");
			expect(screen.getByRole("heading", { name: "my-usage" })).toBeTruthy();
			const { links, targets } = await navTargets();
			expect(links).toHaveLength(11);
			const skills = targets.find(({ id }) => id === "skills");
			expect(skills?.target).toBe(skillsCard());
			expect(
				links.find((link) => link.getAttribute("href") === "#skills")
					?.textContent,
			).toBe("Skills");
			fireEvent.click(screen.getByRole("button", { name: "7 days" }));
			await kpiCost("$7.00");
			expect(pressed("7 days")).toBe("true");
		});

		it("draws the Skills table once a later window answers well, and shows the message again when a later answer is bad", async () => {
			// A new window is a new answer here, but so is a new section: that this is the boundary
			// resetting (not the section mounting afresh) is proven by App.live.test.tsx, where the
			// same window is refreshed in place.
			render(
				<App
					loadDay={neverLoadDay}
					save={noSave}
					load={overTheWire(skillsNullWhen((w) => w !== "7d"))}
				/>,
			);
			await kpiCost("$30.00");
			expect(within(skillsCard()).getByRole("alert")).toBeTruthy();

			fireEvent.click(screen.getByRole("button", { name: "7 days" }));
			await kpiCost("$7.00");
			expect(within(skillsCard()).queryByRole("alert")).toBeNull();
			expect(within(skillsCard()).getByRole("table").textContent).toContain(
				"pdf",
			);
			expect(screen.queryByText(MESSAGE)).toBeNull();

			fireEvent.click(screen.getByRole("button", { name: "90 days" }));
			await kpiCost("$90.00");
			expect(within(skillsCard()).getByRole("alert").textContent).toContain(
				MESSAGE,
			);
			expect(within(skillsCard()).queryByRole("table")).toBeNull();
		});

		it("shows messages in the Efficiency and Skills cards when efficiency is null, since both read it inside their own boundary", async () => {
			render(
				<App
					loadDay={neverLoadDay}
					save={noSave}
					load={overTheWire((window) => ({
						...payloadFor(window, costFor(window)),
						efficiency: null,
					}))}
				/>,
			);
			await screen.findByRole("navigation", { name: "Sections" });
			expect(alertedSections()).toEqual([
				SECTION_IDS.efficiency,
				SECTION_IDS.skills,
			]);
			expect(screen.getAllByRole("alert")).toHaveLength(2);
			expectPageKept();
		});

		it.each([
			{
				fault: "previous is null",
				bad: { previous: null },
				failed: [SECTION_IDS.overview, SECTION_IDS.dailyCost],
			},
			{
				fault: "previousByModel is null",
				bad: { previousByModel: null },
				failed: [SECTION_IDS.byModel],
			},
			{
				fault: "efficiency.toolCalls is null",
				bad: {
					efficiency: { ...payloadFor("30d", 30).efficiency, toolCalls: null },
				},
				failed: [SECTION_IDS.efficiency],
			},
			{
				fault: "skills is null",
				bad: { skills: null },
				failed: [SECTION_IDS.skills],
			},
			{
				fault: "latency is null",
				bad: { latency: null },
				failed: [SECTION_IDS.latency],
			},
			{
				fault: "projects is null",
				bad: { projects: null },
				failed: [SECTION_IDS.projects],
			},
			{
				fault: "sessions is null",
				bad: { sessions: null },
				failed: [SECTION_IDS.sessions],
			},
			{
				fault: "breakdown is null",
				bad: { breakdown: null },
				failed: [SECTION_IDS.export],
			},
			{
				fault: "a day's bySource is null",
				bad: (window: WindowSelection) => ({
					days: payloadFor(window, costFor(window)).days.map((day, i) =>
						i === 0 ? { ...day, bySource: null } : day,
					),
				}),
				failed: [SECTION_IDS.dailyCost],
			},
		])(
			"when $fault, only the card(s) that read it show a message, and the header and the other sections stay",
			async ({ bad, failed }) => {
				render(
					<App
						loadDay={neverLoadDay}
						save={noSave}
						load={overTheWire((window) => ({
							...payloadFor(window, costFor(window)),
							...(typeof bad === "function" ? bad(window) : bad),
						}))}
					/>,
				);
				await screen.findByRole("navigation", { name: "Sections" });
				expect(alertedSections()).toEqual(failed);
				expect(screen.getAllByRole("alert")).toHaveLength(failed.length);
				expect(caught.length).toBeGreaterThan(0);
				expectPageKept();
			},
		);

		it("catches a failure outside any section in one outer message, keeping the header and the pickers, and draws the sections once a window answers well", async () => {
			document.title = "left over";
			render(
				<App
					loadDay={neverLoadDay}
					save={noSave}
					load={overTheWire((window) => ({
						...payloadFor(window, costFor(window)),
						// Dashboard reads the days for the model labels before any section draws.
						days:
							window === "30d" ? {} : payloadFor(window, costFor(window)).days,
					}))}
				/>,
			);
			const alert = await screen.findByRole("alert");
			expect(alert.textContent).toContain(MESSAGE);
			expect(screen.getAllByRole("alert")).toHaveLength(1);
			expect(
				screen.queryByRole("region", { name: "Notional Cost" }),
			).toBeNull();
			expect(screen.getByRole("heading", { name: "my-usage" })).toBeTruthy();
			expect(screen.getByRole("group", { name: "Time window" })).toBeTruthy();
			// Days which cannot be summed are no answer to name: the tab keeps the page's name.
			expect(document.title).toBe("my-usage");

			fireEvent.click(screen.getByRole("button", { name: "7 days" }));
			await kpiCost("$7.00");
			expect(document.title).toBe("$7.00 · Last 7 days - my-usage");
			expect(screen.queryByRole("alert")).toBeNull();
			expect(
				within(screen.getByRole("region", { name: "By model" })).getByRole(
					"table",
				),
			).toBeTruthy();
		});

		it("shows the message in the Daily Cost card when its day drawer throws, and the other sections stay", async () => {
			window.history.replaceState(null, "", "/?day=2026-09-01");
			render(
				<App
					loadDay={(day, source) =>
						loadDayResponses(
							// A list that is not one: the drawer reads its length while drawing.
							async () =>
								new Response(
									JSON.stringify({ day, responses: null, total: 0 }),
								),
							day,
							source,
						)
					}
					save={noSave}
					load={async () => PAYLOAD}
				/>,
			);
			// The drawer asks for its list once it is open, and throws when the answer arrives.
			const alert = await screen.findByRole("alert");
			const card = screen.getByRole("region", { name: "Daily Cost" });
			expect(within(card).getByRole("alert")).toBe(alert);
			expect(alert.textContent).toContain(MESSAGE);
			expect(
				within(screen.getByRole("region", { name: "Skills" })).getByRole(
					"table",
				),
			).toBeTruthy();
			expect(screen.getAllByRole("alert")).toHaveLength(1);
			expect(card.id).toBe("daily-cost");
		});
	});
});

/** A one-day payload whose cost says which window it is for, so a test can tell them apart. */
function payloadFor(window: WindowSelection, cost: number): UsagePayload {
	const name = typeof window === "string" ? window : "custom";
	return {
		days: [
			{
				day: "2026-09-01",
				byModel: {
					[`p/${name}-model`]: {
						provider: "p",
						model: `${name}-model`,
						notionalCost: cost,
						tokens: 10,
						unpricedTokens: 0,
						responses: 1,
					},
				},
				bySource: {},
				notionalCost: cost,
				tokens: 10,
				responses: 1,
				tokenBuckets: {
					input: 10,
					output: 0,
					reasoning: 0,
					cacheRead: 0,
					cacheWrite: 0,
				},
			},
		],
		toolDays: [
			{ day: "2026-09-01", toolReportingResponses: 0, toolUsingResponses: 0 },
		],
		previous: { notionalCost: cost / 2, tokens: 10, responses: 1 },
		previousByModel: [],
		rates: [],
		pricedTokens: [],
		efficiency: {
			responses: 1,
			input: 10,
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
		projects: [],
		sessions: [],
		sessionCount: 0,
		breakdown: [],
		latency: {
			sources: [],
			byModel: [],
			overall: null,
			buckets: [0, 0, 0, 0, 0, 0, 0],
			byCacheBehavior: cacheLatency(),
		},
		sources: [],
		planMonthlyPrice: null,
		skipped: { skipped: 0, total: 1 },
		oldestDays: {},
		timeZone: "UTC",
		reading: { newest: {}, skipped: 0, total: 1 },
	};
}

/** The payload over `days`, with a tool-count entry for each, as the server answers. */
function withDays(payload: UsagePayload, days: DayBucket[]): UsagePayload {
	return {
		...payload,
		days,
		toolDays: days.map((d) => ({
			day: d.day,
			toolReportingResponses: 0,
			toolUsingResponses: 0,
		})),
	};
}

/**
 * The payload with `count` days: quiet ones before its own day, as the server answers a window of that
 * length, so what a test says about the length (the "previous N days" label) is true of the data.
 */
function spanning(payload: UsagePayload, count: number): UsagePayload {
	const [last] = payload.days as [DayBucket];
	const quiet = Array.from({ length: count - 1 }, (_, i) => ({
		...last,
		day: `2026-08-${String(31 - (count - 2 - i)).padStart(2, "0")}`,
		byModel: {},
		bySource: {},
		notionalCost: 0,
		tokens: 0,
		responses: 0,
	}));
	return withDays(payload, [...quiet, last]);
}

const COSTS: Record<UsageWindow, number> = {
	today: 1,
	"7d": 7,
	"30d": 30,
	"90d": 90,
	mtd: 15,
	"last-month": 31,
};

/** What a window's payload costs: its own figure, and $11 for any custom range. */
function costFor(window: WindowSelection): number {
	return typeof window === "string" ? COSTS[window] : 11;
}

/** A load that records the window of every request and answers with that window's payload. */
function recordingLoad() {
	const requested: WindowSelection[] = [];
	const load = async (window: WindowSelection) => {
		requested.push(window);
		return payloadFor(window, costFor(window));
	};
	return { requested, load };
}

interface Stale {
	resolve: (payload: UsagePayload) => void;
	reject: (error: Error) => void;
}

/** Waits for the headline cost tile to show `amount`. */
async function kpiCost(amount: string) {
	await waitFor(() =>
		expect(
			within(screen.getByRole("region", { name: "Notional Cost" })).getByText(
				amount,
			),
		).toBeTruthy(),
	);
}

function pressed(name: string): string | null {
	return screen.getByRole("button", { name }).getAttribute("aria-pressed");
}

describe("App: the time-window picker", () => {
	it("offers Today, 7, 30 and 90 days, month to date, last month and a custom range, with the default (30 days) selected", async () => {
		const { requested, load } = recordingLoad();
		render(<App loadDay={neverLoadDay} save={noSave} load={load} />);
		const group = screen.getByRole("group", { name: "Time window" });
		expect(
			within(group)
				.getAllByRole("button")
				.map((b) => b.textContent),
		).toEqual([
			"Today",
			"7 days",
			"30 days",
			"90 days",
			"Month to date",
			"Last month",
			"Custom",
		]);
		expect(pressed("30 days")).toBe("true");
		expect(pressed("Today")).toBe("false");
		expect(pressed("Custom")).toBe("false");
		expect(pressed("7 days")).toBe("false");
		await screen.findByRole("region", { name: "Notional Cost" });
		expect(requested).toEqual(["30d"]);
	});

	it("starts on the window named in the URL, so a reload keeps it", async () => {
		window.history.replaceState(null, "", "/?window=7d");
		const { requested, load } = recordingLoad();
		render(<App loadDay={neverLoadDay} save={noSave} load={load} />);
		const cost = await screen.findByRole("region", { name: "Notional Cost" });
		expect(requested).toEqual(["7d"]);
		expect(pressed("7 days")).toBe("true");
		expect(pressed("30 days")).toBe("false");
		expect(cost.textContent).toContain("$7.00");
		expect(cost.textContent).toContain("Last 7 days");
	});

	it("choosing Today asks for it, puts it in the address, and the tiles and By Model compare with yesterday by the same time", async () => {
		// Each window answers with its real number of days: 30 for the default, one for Today.
		const requested: WindowSelection[] = [];
		const load = async (window: WindowSelection) => {
			requested.push(window);
			return spanning(
				payloadFor(window, costFor(window)),
				window === "today" ? 1 : 30,
			);
		};
		render(<App loadDay={neverLoadDay} save={noSave} load={load} />);
		await screen.findByRole("region", { name: "Notional Cost" });
		const kpi = () => screen.getByRole("region", { name: "Notional Cost" });
		expect(within(kpi()).getByRole("img").getAttribute("aria-label")).toMatch(
			/ versus the previous 30 days$/,
		);
		fireEvent.click(screen.getByRole("button", { name: "Today" }));
		await kpiCost("$1.00");
		expect(requested).toEqual(["30d", "today"]);
		expect(pressed("Today")).toBe("true");
		expect(pressed("30 days")).toBe("false");
		expect(window.location.search).toBe("?window=today");
		expect(kpi().textContent).toContain("Today");
		expect(kpi().textContent).not.toContain("Last");
		expect(within(kpi()).getByRole("img").getAttribute("aria-label")).toMatch(
			/ versus yesterday by the same time$/,
		);
		expect(kpi().textContent).toContain("vs yesterday by the same time");
		const byModel = screen.getByRole("region", { name: "By model" });
		const modelBadges = within(byModel)
			.getAllByRole("img")
			.filter((badge) => badge.getAttribute("aria-label")?.includes("versus"));
		expect(modelBadges.length).toBeGreaterThan(0);
		for (const badge of modelBadges) {
			expect(badge.getAttribute("aria-label")).toMatch(
				/ versus yesterday by the same time$/,
			);
		}
		// The chart's caption says Today too, rather than counting its days.
		const chart = screen.getByRole("region", { name: "Daily Cost" });
		expect(chart.textContent).toContain("Today");
		expect(chart.textContent).not.toMatch(/Last \d+ days/);
		// Its dashed reference line is yesterday's part-day total, not a per-day average.
		expect(chart.textContent).toContain("Yesterday by this time $0.50");
		expect(chart.textContent).not.toContain("Prev period avg");
		expect(
			screen.getByRole("img", { name: /^Daily / }).getAttribute("aria-label"),
		).toContain("Yesterday by this time $0.50");
		expect(byModel.textContent).toContain(
			"vs yesterday by the same time (cost)",
		);
		await expectNoAxeViolations(document.body);
	});

	it("starts on Today when the URL says so", async () => {
		window.history.replaceState(null, "", "/?window=today");
		const { requested, load } = recordingLoad();
		render(<App loadDay={neverLoadDay} save={noSave} load={load} />);
		await kpiCost("$1.00");
		expect(requested).toEqual(["today"]);
		expect(pressed("Today")).toBe("true");
		expect(pressed("30 days")).toBe("false");
	});

	it("choosing Today from a URL on 7 days, Back returns to the window before and Forward to Today", async () => {
		window.history.replaceState(null, "", "/?window=7d");
		const { requested, load } = recordingLoad();
		render(<App loadDay={neverLoadDay} save={noSave} load={load} />);
		await screen.findByRole("region", { name: "Notional Cost" });
		fireEvent.click(screen.getByRole("button", { name: "Today" }));
		await kpiCost("$1.00");
		await act(async () => {
			window.history.back();
		});
		await waitFor(() => expect(pressed("7 days")).toBe("true"));
		await kpiCost("$7.00");
		expect(pressed("Today")).toBe("false");
		expect(requested).toEqual(["7d", "today", "7d"]);
		await act(async () => {
			window.history.forward();
		});
		await waitFor(() => expect(pressed("Today")).toBe("true"));
		await kpiCost("$1.00");
	});

	it("starts on month to date when the URL says so, and labels it as such", async () => {
		window.history.replaceState(null, "", "/?window=mtd");
		const { load } = recordingLoad();
		render(<App loadDay={neverLoadDay} save={noSave} load={load} />);
		const cost = await screen.findByRole("region", { name: "Notional Cost" });
		expect(pressed("Month to date")).toBe("true");
		expect(cost.textContent).toContain("Month to date");
		// The chart's caption names the window too, rather than counting its days ("Last 1 days").
		const chart = screen.getByRole("region", { name: "Daily Cost" });
		expect(chart.textContent).toContain("Month to date");
		expect(chart.textContent).not.toMatch(/Last \d+ days/);
	});

	it("starts on last month when the URL says so, and labels it as such", async () => {
		window.history.replaceState(null, "", "/?window=last-month");
		const { requested, load } = recordingLoad();
		render(<App loadDay={neverLoadDay} save={noSave} load={load} />);
		const cost = await screen.findByRole("region", { name: "Notional Cost" });
		expect(requested).toEqual(["last-month"]);
		expect(pressed("Last month")).toBe("true");
		expect(pressed("30 days")).toBe("false");
		expect(cost.textContent).toContain("Last month");
		const chart = screen.getByRole("region", { name: "Daily Cost" });
		expect(chart.textContent).toContain("Last month");
		expect(chart.textContent).not.toMatch(/Last \d+ days/);
	});

	it("choosing Last month asks for it and puts it in the address, where a reload finds it", async () => {
		const first = recordingLoad();
		const view = render(
			<App loadDay={neverLoadDay} save={noSave} load={first.load} />,
		);
		await screen.findByRole("region", { name: "Notional Cost" });
		fireEvent.click(screen.getByRole("button", { name: "Last month" }));
		await kpiCost("$31.00");
		expect(first.requested).toEqual(["30d", "last-month"]);
		expect(window.location.search).toBe("?window=last-month");
		view.unmount();

		const reloaded = recordingLoad();
		render(<App loadDay={neverLoadDay} save={noSave} load={reloaded.load} />);
		await kpiCost("$31.00");
		expect(reloaded.requested).toEqual(["last-month"]);
		expect(pressed("Last month")).toBe("true");
	});

	it("an unknown window in the URL falls back to the default", async () => {
		window.history.replaceState(null, "", "/?window=forever");
		const { requested, load } = recordingLoad();
		render(<App loadDay={neverLoadDay} save={noSave} load={load} />);
		await screen.findByRole("region", { name: "Notional Cost" });
		expect(requested).toEqual(["30d"]);
		expect(pressed("30 days")).toBe("true");
	});

	it("choosing a window refetches, updates the URL, and the KPIs, chart and table follow", async () => {
		const { requested, load } = recordingLoad();
		render(<App loadDay={neverLoadDay} save={noSave} load={load} />);
		await screen.findByRole("region", { name: "Notional Cost" });

		fireEvent.click(screen.getByRole("button", { name: "90 days" }));
		await kpiCost("$90.00");
		expect(requested).toEqual(["30d", "90d"]);
		expect(window.location.search).toBe("?window=90d");
		expect(pressed("90 days")).toBe("true");
		expect(pressed("30 days")).toBe("false");
		const kpi = screen.getByRole("region", { name: "Notional Cost" });
		expect(kpi.textContent).toContain("Last 90 days");
		const modelTable = within(
			screen.getByRole("region", { name: "By model" }),
		).getByRole("table");
		expect(modelTable.textContent).toContain("90d-model");
		expect(modelTable.textContent).not.toContain("30d-model");
		// The chart follows too: its legend names the 90-day payload's model and its caption the window.
		const chart = screen.getByRole("region", { name: "Daily Cost" });
		const legend = within(chart).getByRole("list", { name: "Legend" });
		expect(legend.textContent).toBe("90d-model");
		expect(chart.textContent).toContain("Last 90 days");
		expect(chart.textContent).not.toContain("30d-model");
	});

	it("clicking the window that is already selected neither refetches nor adds a history entry", async () => {
		const { requested, load } = recordingLoad();
		render(<App loadDay={neverLoadDay} save={noSave} load={load} />);
		await screen.findByRole("region", { name: "Notional Cost" });
		const entries = window.history.length;
		fireEvent.click(screen.getByRole("button", { name: "30 days" }));
		expect(window.history.length).toBe(entries);
		expect(requested).toEqual(["30d"]);
	});

	it("picking the default window again leaves the URL clean", async () => {
		window.history.replaceState(null, "", "/?window=7d&keep=1");
		const { requested, load } = recordingLoad();
		render(<App loadDay={neverLoadDay} save={noSave} load={load} />);
		await screen.findByRole("region", { name: "Notional Cost" });
		fireEvent.click(screen.getByRole("button", { name: "30 days" }));
		await kpiCost("$30.00");
		expect(requested).toEqual(["7d", "30d"]);
		expect(window.location.search).toBe("?keep=1");
	});

	it("shows the loading skeleton while the new window loads, keeping the picker", async () => {
		let release: (p: UsagePayload) => void = () => {};
		const load = (window: WindowSelection) =>
			window === "7d"
				? new Promise<UsagePayload>((r) => {
						release = r;
					})
				: Promise.resolve(payloadFor(window, costFor(window)));
		render(<App loadDay={neverLoadDay} save={noSave} load={load} />);
		await screen.findByRole("region", { name: "Notional Cost" });
		fireEvent.click(screen.getByRole("button", { name: "7 days" }));
		expect(await screen.findByLabelText("Loading usage")).toBeTruthy();
		expect(pressed("7 days")).toBe("true");
		await act(async () => release(payloadFor("7d", 7)));
		await kpiCost("$7.00");
	});

	it.each([
		["answer", (stale: Stale) => stale.resolve(payloadFor("7d", 7))],
		["failure", (stale: Stale) => stale.reject(new Error("too late"))],
	])(
		"a slow %s for a window you've already left never replaces the current one",
		async (_name, settle) => {
			const stale: Stale = { resolve: () => {}, reject: () => {} };
			const load = (window: WindowSelection) =>
				window === "7d"
					? new Promise<UsagePayload>((resolve, reject) => {
							stale.resolve = resolve;
							stale.reject = reject;
						})
					: Promise.resolve(payloadFor(window, costFor(window)));
			window.history.replaceState(null, "", "/?window=7d");
			render(<App loadDay={neverLoadDay} save={noSave} load={load} />);
			fireEvent.click(screen.getByRole("button", { name: "90 days" }));
			await kpiCost("$90.00");
			await act(async () => settle(stale));
			const kpi = screen.getByRole("region", { name: "Notional Cost" });
			expect(kpi.textContent).toContain("$90.00");
			expect(kpi.textContent).not.toContain("$7.00");
			expect(screen.queryByRole("alert")).toBeNull();
		},
	);

	it("a failed load for the chosen window shows the error, and another window can be picked", async () => {
		const load = (window: WindowSelection) =>
			window === "90d"
				? Promise.reject(new Error("couldn't load (HTTP 500)"))
				: Promise.resolve(payloadFor(window, costFor(window)));
		render(<App loadDay={neverLoadDay} save={noSave} load={load} />);
		await screen.findByRole("region", { name: "Notional Cost" });
		fireEvent.click(screen.getByRole("button", { name: "90 days" }));
		expect((await screen.findByRole("alert")).textContent).toContain(
			"couldn't load (HTTP 500)",
		);
		fireEvent.click(screen.getByRole("button", { name: "7 days" }));
		await kpiCost("$7.00");
		expect(screen.queryByRole("alert")).toBeNull();
	});

	it("follows the browser's back button between windows", async () => {
		const { requested, load } = recordingLoad();
		render(<App loadDay={neverLoadDay} save={noSave} load={load} />);
		await screen.findByRole("region", { name: "Notional Cost" });
		fireEvent.click(screen.getByRole("button", { name: "7 days" }));
		await kpiCost("$7.00");

		await act(async () => {
			window.history.back();
		});
		await waitFor(() => expect(pressed("30 days")).toBe("true"));
		await kpiCost("$30.00");
		expect(requested).toEqual(["30d", "7d", "30d"]);
	});
});

const SOURCE_COSTS: Record<string, number> = {
	all: 10,
	opencode: 1,
	claude: 6,
	codex: 3,
};

/**
 * The payload for one source (or all of them: null) in one window: the cost says which source it
 * is for, and every source is listed whichever one was asked for, as the data route does.
 */
function payloadForSource(
	window: WindowSelection,
	source: string | null,
	sources = ["opencode", "claude", "codex"],
): UsagePayload {
	const name = typeof window === "string" ? window : "custom";
	const known = source !== null && sources.includes(source);
	const cost = SOURCE_COSTS[known ? source : "all"] as number;
	const base = payloadFor(window, cost);
	const [day] = base.days as [DayBucket];
	return {
		...base,
		breakdown: [
			{
				day: "2026-09-01",
				source: known ? source : "claude",
				provider: "p",
				model: `${name}-model`,
				responses: 1,
				input: 10,
				output: 0,
				cacheRead: 0,
				cacheWrite: 0,
				reasoning: 0,
				notionalCost: cost,
				unpricedTokens: 0,
			},
		],
		days: [
			{
				...day,
				bySource: known
					? { [source]: { notionalCost: cost, tokens: 10, responses: 1 } }
					: {
							claude: { notionalCost: 6, tokens: 6, responses: 1 },
							codex: { notionalCost: 4, tokens: 4, responses: 1 },
						},
			},
		],
		sources,
	};
}

/** A load that records the window and source of every request and answers for that source. */
function sourceLoad(sources?: string[]) {
	const requested: [WindowSelection, string | null][] = [];
	const load = async (window: WindowSelection, source: string | null) => {
		requested.push([window, source]);
		return payloadForSource(window, source, sources);
	};
	return { requested, load };
}

function sourceButtons(): string[] {
	return within(screen.getByRole("group", { name: "Source" }))
		.getAllByRole("button")
		.map((b) => b.textContent ?? "");
}

describe("App: Efficiency over time", () => {
	/** A payload whose one day has `responses` responses and `input` fresh input tokens. */
	function efficiencyPayload(
		window: WindowSelection,
		source: string | null,
		input: number,
		toolCounts: [number, number],
	): UsagePayload {
		const base = payloadForSource(window, source);
		const [first] = base.days as [DayBucket];
		return {
			...base,
			days: [
				{
					...first,
					responses: 2,
					tokenBuckets: { ...first.tokenBuckets, input, cacheRead: 0 },
				},
			],
			// The window's mix is the sum of that one day, as the data route builds it.
			efficiency: {
				...base.efficiency,
				responses: 2,
				input,
				output: 0,
				cacheRead: 0,
				cacheWrite: 0,
				toolReportingResponses: toolCounts[0],
				toolUsingResponses: toolCounts[1],
			},
			toolDays: [
				{
					day: first.day,
					toolReportingResponses: toolCounts[0],
					toolUsingResponses: toolCounts[1],
				},
			],
		};
	}

	/** The Efficiency card's chart table, opened: each day's row as cell text. */
	async function efficiencyRows(): Promise<string[][]> {
		const card = await screen.findByRole("region", { name: "Efficiency" });
		const summary = await within(card).findByText(
			"Efficiency over time data table",
		);
		const details = summary.closest("details") as HTMLDetailsElement;
		if (!details.open) fireEvent.click(summary);
		await waitFor(() => expect(details.querySelector("table")).not.toBeNull());
		return [...details.querySelectorAll("tr")].map((row) =>
			[...row.querySelectorAll("th, td")].map((cell) => cell.textContent ?? ""),
		);
	}

	it("draws each answer's own days and tool counts, so another window or source redraws it", async () => {
		const asked: [WindowSelection, string | null][] = [];
		const load = async (window: WindowSelection, source: string | null) => {
			asked.push([window, source]);
			if (source === "claude")
				return efficiencyPayload(window, source, 2_000, [2, 2]);
			if (window === "7d")
				return efficiencyPayload(window, source, 6_000, [0, 0]);
			return efficiencyPayload(window, source, 4_000, [2, 1]);
		};
		render(<App loadDay={neverLoadDay} save={noSave} load={load} />);
		expect(await efficiencyRows()).toEqual([
			["Day", "Avg input per response", "Cache hit rate", "Tool-use rate"],
			["2026-09-01", "2.0k", "0.0%", "50.0%"],
		]);
		fireEvent.click(screen.getByRole("button", { name: "7 days" }));
		await waitFor(() => expect(asked.at(-1)).toEqual(["7d", null]));
		await waitFor(async () =>
			expect(await efficiencyRows()).toEqual([
				["Day", "Avg input per response", "Cache hit rate"],
				["2026-09-01", "3.0k", "0.0%"],
			]),
		);
		fireEvent.click(screen.getByRole("button", { name: "Claude Code" }));
		await waitFor(() => expect(asked.at(-1)).toEqual(["7d", "claude"]));
		await waitFor(async () =>
			expect(await efficiencyRows()).toEqual([
				["Day", "Avg input per response", "Cache hit rate", "Tool-use rate"],
				["2026-09-01", "1.0k", "0.0%", "100.0%"],
			]),
		);
	});
});

describe("App: hiding outlier days on the Efficiency chart", () => {
	/** Five days averaging 10k, 10k, 12k, 14k and `last` input: the last is the outlier at 200k. */
	function outlierPayload(
		window: WindowSelection,
		source: string | null,
		last = 200_000,
	): UsagePayload {
		const base = payloadForSource(window, source);
		const [first] = base.days as [DayBucket];
		const inputs = [10_000, 10_000, 12_000, 14_000, last];
		return {
			...base,
			days: inputs.map((input, i) => ({
				...first,
				day: `2026-09-0${i + 1}`,
				responses: 1,
				tokenBuckets: { ...first.tokenBuckets, input, cacheRead: 0 },
			})),
			efficiency: {
				...base.efficiency,
				responses: 5,
				input: inputs.reduce((sum, input) => sum + input, 0),
				output: 0,
				cacheRead: 0,
				cacheWrite: 0,
				toolReportingResponses: 0,
				toolUsingResponses: 0,
			},
			toolDays: inputs.map((_, i) => ({
				day: `2026-09-0${i + 1}`,
				toolReportingResponses: 0,
				toolUsingResponses: 0,
			})),
		};
	}

	const outlierLoad = async (window: WindowSelection, source: string | null) =>
		outlierPayload(window, source);

	/** The button, found once the Efficiency card has drawn: it reads Hide or Show. */
	const toggle = (name: string) => screen.findByRole("button", { name });

	it("keeps the choice when another window is picked, through the loading skeleton", async () => {
		render(<App loadDay={neverLoadDay} save={noSave} load={outlierLoad} />);
		fireEvent.click(await toggle("Hide 1 outlier day"));
		expect(
			(await toggle("Show 1 outlier day")).getAttribute("aria-pressed"),
		).toBe("true");
		fireEvent.click(screen.getByRole("button", { name: "7 days" }));
		const button = await toggle("Show 1 outlier day");
		expect(button.getAttribute("aria-pressed")).toBe("true");
		expect(screen.getByText(/^Hidden: 2026-09-05/)).toBeTruthy();
	});

	it("keeps the choice when another source is picked", async () => {
		render(<App loadDay={neverLoadDay} save={noSave} load={outlierLoad} />);
		fireEvent.click(await toggle("Hide 1 outlier day"));
		await toggle("Show 1 outlier day");
		fireEvent.click(await screen.findByRole("button", { name: "Claude Code" }));
		const button = await toggle("Show 1 outlier day");
		expect(button.getAttribute("aria-pressed")).toBe("true");
		expect(screen.getByText(/^Hidden: 2026-09-05/)).toBeTruthy();
	});

	it("shows the outliers again once the reader presses Show, and that holds across a window too", async () => {
		render(<App loadDay={neverLoadDay} save={noSave} load={outlierLoad} />);
		fireEvent.click(await toggle("Hide 1 outlier day"));
		fireEvent.click(await toggle("Show 1 outlier day"));
		fireEvent.click(screen.getByRole("button", { name: "7 days" }));
		const button = await toggle("Hide 1 outlier day");
		expect(button.getAttribute("aria-pressed")).toBe("false");
		expect(screen.queryByText(/^Hidden: /)).toBeNull();
	});

	it("keeps the choice through a live refresh, and the refreshed days arrive hidden", async () => {
		const fake = fakePollEnv();
		let generation = 1;
		let version: UsageVersion = {
			newest: { claude: "t1" },
			skipped: 0,
			total: 1,
		};
		const load = vi.fn(
			async (window: WindowSelection, source: string | null) => ({
				...outlierPayload(window, source, generation === 1 ? 200_000 : 250_000),
				reading: { ...version },
			}),
		);
		render(
			<App
				loadDay={neverLoadDay}
				save={noSave}
				load={load}
				live={{ loadVersion: async () => ({ ...version }), env: fake.env }}
			/>,
		);
		fireEvent.click(await toggle("Hide 1 outlier day"));
		await screen.findByText(/^Hidden: 2026-09-05 \(200\.0k\)$/);
		await act(async () => {});
		generation = 2;
		version = { newest: { claude: "t2" }, skipped: 0, total: 1 };
		await act(async () => {
			fake.tick();
		});
		await screen.findByText(/^Hidden: 2026-09-05 \(250\.0k\)$/);
		expect(load).toHaveBeenCalledTimes(2);
		expect(
			(await toggle("Show 1 outlier day")).getAttribute("aria-pressed"),
		).toBe("true");
	});
});

// By Model's Rank by and the Distribution measure are kept in the address (myusage-gow.73), beside
// the window and the source. Body swaps the dashboard for a loading skeleton at every window or
// source pick, which unmounts both sections, so a choice held in the sections would go back to Cost.
describe("App: the By Model rank and the Distribution measure", () => {
	/** Two models the two measures rank oppositely: alpha leads on cost, beta on tokens. */
	function twoModels(
		window: WindowSelection,
		source: string | null,
	): UsagePayload {
		const base = payloadForSource(window, source);
		const [first] = base.days as [DayBucket];
		const model = (name: string, cost: number, tokens: number) => ({
			provider: "p",
			model: name,
			notionalCost: cost,
			tokens,
			unpricedTokens: 0,
			responses: 1,
		});
		return {
			...base,
			days: [
				{
					...first,
					byModel: {
						"p/alpha": model("alpha", 9, 100),
						"p/beta": model("beta", 1, 300),
					},
					notionalCost: 10,
					tokens: 400,
				},
			],
		};
	}
	const load = async (window: WindowSelection, source: string | null) =>
		twoModels(window, source);

	const inGroup = (group: string, name: string) =>
		within(screen.getByRole("group", { name })).getByRole("button", {
			name: group,
		});
	const rankPressed = (name: string) =>
		inGroup(name, "Rank by").getAttribute("aria-pressed");
	const distPressed = (name: string) =>
		inGroup(name, "Distribution measure").getAttribute("aria-pressed");
	/** The By Model table's models, top row first. */
	const ranked = () =>
		within(
			within(screen.getByRole("region", { name: "By model" })).getAllByRole(
				"table",
			)[0] as HTMLElement,
		)
			.getAllByRole("row")
			.slice(1)
			.map((r) => /^[a-z]+/.exec(r.textContent ?? "")?.[0]);
	const ready = () => screen.findByRole("region", { name: "By model" });

	it("starts on the rank and measure the URL names, so a reload keeps them", async () => {
		window.history.replaceState(
			null,
			"",
			"/?window=7d&rank=tokens&dist=tokens",
		);
		render(<App loadDay={neverLoadDay} save={noSave} load={load} />);
		await ready();
		expect(rankPressed("Tokens")).toBe("true");
		expect(rankPressed("Cost")).toBe("false");
		expect(distPressed("Tokens")).toBe("true");
		expect(distPressed("Cost")).toBe("false");
		expect(ranked()).toEqual(["beta", "alpha"]);
	});

	it("keeps Rank by Tokens when the 7 days window is picked: still ranked by tokens once it has loaded, and both parameters in the address", async () => {
		render(<App loadDay={neverLoadDay} save={noSave} load={load} />);
		await ready();
		expect(ranked()).toEqual(["alpha", "beta"]);
		fireEvent.click(inGroup("Tokens", "Rank by"));
		expect(ranked()).toEqual(["beta", "alpha"]);
		fireEvent.click(screen.getByRole("button", { name: "7 days" }));
		expect(await screen.findByLabelText("Loading usage")).toBeTruthy();
		await ready();
		expect(rankPressed("Tokens")).toBe("true");
		expect(ranked()).toEqual(["beta", "alpha"]);
		expect(window.location.search).toContain("rank=tokens");
		expect(window.location.search).toContain("window=7d");
	});

	it("keeps the Distribution measure when a window or a source is picked", async () => {
		render(<App loadDay={neverLoadDay} save={noSave} load={load} />);
		await ready();
		fireEvent.click(inGroup("Tokens", "Distribution measure"));
		fireEvent.click(screen.getByRole("button", { name: "90 days" }));
		await ready();
		expect(distPressed("Tokens")).toBe("true");
		expect(rankPressed("Cost")).toBe("true");
		fireEvent.click(await screen.findByRole("button", { name: "Claude Code" }));
		await ready();
		expect(distPressed("Tokens")).toBe("true");
		expect(new URLSearchParams(window.location.search).get("dist")).toBe(
			"tokens",
		);
		expect(new URLSearchParams(window.location.search).get("source")).toBe(
			"claude",
		);
	});

	it("keeps the rank when a source is picked", async () => {
		render(<App loadDay={neverLoadDay} save={noSave} load={load} />);
		await ready();
		fireEvent.click(inGroup("Responses", "Rank by"));
		fireEvent.click(await screen.findByRole("button", { name: "Codex" }));
		await ready();
		expect(rankPressed("Responses")).toBe("true");
		expect(window.location.search).toContain("rank=responses");
		expect(window.location.search).toContain("source=codex");
	});

	it("a toggle replaces the history entry, so a window pick then Back returns to the entry that holds the rank", async () => {
		render(<App loadDay={neverLoadDay} save={noSave} load={load} />);
		await ready();
		const entries = window.history.length;
		fireEvent.click(inGroup("Tokens", "Rank by"));
		fireEvent.click(inGroup("Tokens", "Distribution measure"));
		expect(window.history.length).toBe(entries);
		fireEvent.click(screen.getByRole("button", { name: "7 days" }));
		await ready();
		expect(window.history.length).toBe(entries + 1);
		await act(async () => {
			window.history.back();
		});
		await waitFor(() => expect(pressed("30 days")).toBe("true"));
		await ready();
		expect(rankPressed("Tokens")).toBe("true");
		expect(distPressed("Tokens")).toBe("true");
		expect(window.location.search).toBe("?rank=tokens&dist=tokens");
		await act(async () => {
			window.history.forward();
		});
		await waitFor(() => expect(pressed("7 days")).toBe("true"));
		await ready();
		expect(rankPressed("Tokens")).toBe("true");
		expect(window.location.search).toBe("?rank=tokens&dist=tokens&window=7d");
	});

	it("keeps both choices through a live refresh, whose new payload arrives ranked by the choice", async () => {
		const fake = fakePollEnv();
		let generation = 1;
		let version: UsageVersion = {
			newest: { claude: "t1" },
			skipped: 0,
			total: 1,
		};
		// The refreshed payload holds a third model: the most tokens, the least cost.
		const refreshing = async (
			window: WindowSelection,
			source: string | null,
		) => {
			const base = twoModels(window, source);
			if (generation === 1) return base;
			const [first] = base.days as [DayBucket];
			return {
				...base,
				days: [
					{
						...first,
						byModel: {
							...first.byModel,
							"p/gamma": {
								provider: "p",
								model: "gamma",
								notionalCost: 0.5,
								tokens: 900,
								unpricedTokens: 0,
								responses: 1,
							},
						},
					},
				],
			};
		};
		render(
			<App
				loadDay={neverLoadDay}
				save={noSave}
				load={refreshing}
				live={{ loadVersion: async () => ({ ...version }), env: fake.env }}
			/>,
		);
		await ready();
		fireEvent.click(inGroup("Tokens", "Rank by"));
		fireEvent.click(inGroup("Tokens", "Distribution measure"));
		expect(ranked()).toEqual(["beta", "alpha"]);
		await act(async () => {});
		generation = 2;
		version = { newest: { claude: "t2" }, skipped: 0, total: 1 };
		await act(async () => {
			fake.tick();
		});
		await waitFor(() => expect(ranked()).toEqual(["gamma", "beta", "alpha"]));
		expect(rankPressed("Tokens")).toBe("true");
		expect(distPressed("Tokens")).toBe("true");
	});
});

// Each table's sort is kept in the address (myusage-gow.74), as `projects`, `sessions`, `skills`
// and `latency` with `<column>.<asc|desc>`. Body swaps the dashboard for a loading skeleton at every
// window or source pick, which unmounts the tables, so a sort held in them would go back to the
// default order.
describe("App: the tables' sorts", () => {
	/** Three models and two sessions that the default order and the p95 or Tokens order rank apart. */
	function tables(
		window: WindowSelection,
		source: string | null,
	): UsagePayload {
		const base = payloadForSource(window, source);
		const model = (name: string, responses: number, p95: number) => ({
			provider: "p",
			model: name,
			responses,
			p50: 500,
			p95,
			p99: p95,
		});
		const [first] = PAYLOAD.sessions as [SessionTotals];
		return {
			...base,
			latency: {
				...PAYLOAD.latency,
				byModel: [
					model("alpha", 5, 3_800),
					model("beta", 2, 9_000),
					model("gamma", 1, 1_000),
				],
			},
			sessions: [
				first,
				{
					...first,
					sessionId: "ses_other",
					project: "/home/me/code/lib",
					tokens: 900,
					notionalCost: 0.5,
				},
			],
			sessionCount: 2,
		};
	}
	const load = async (window: WindowSelection, source: string | null) =>
		tables(window, source);

	const latencyTable = async () =>
		within(
			await screen.findByRole("table", { name: "Response latency by model" }),
		);
	const latencyP95 = async () =>
		(await latencyTable()).getByRole("columnheader", { name: "p95" });
	const latencyModels = async () =>
		(await latencyTable())
			.getAllByRole("row")
			.slice(1)
			.map((r) => /alpha|beta|gamma|delta/.exec(r.textContent ?? "")?.[0]);
	const sessionsRegion = async () =>
		within(await screen.findByRole("region", { name: "Sessions" }));
	const sessionProjects = async () =>
		(await sessionsRegion())
			.getAllByRole("row")
			.slice(1)
			.map((r) => /code\/(app|lib)/.exec(r.textContent ?? "")?.[1]);
	const sessionTokens = async () =>
		(await sessionsRegion()).getByRole("columnheader", { name: "Tokens" });
	const search = () => new URLSearchParams(window.location.search);

	it("keeps the Response latency sort by p95 when the 7 days window is picked: the header is sorted, the rows are in order, and both parameters are in the address", async () => {
		render(<App loadDay={neverLoadDay} save={noSave} load={load} />);
		expect(await latencyModels()).toEqual(["alpha", "beta", "gamma"]);
		fireEvent.click(
			within(await latencyP95()).getByRole("button", { name: "p95" }),
		);
		expect((await latencyP95()).getAttribute("aria-sort")).toBe("descending");
		expect(await latencyModels()).toEqual(["beta", "alpha", "gamma"]);
		fireEvent.click(screen.getByRole("button", { name: "7 days" }));
		expect(await screen.findByLabelText("Loading usage")).toBeTruthy();
		expect((await latencyP95()).getAttribute("aria-sort")).toBe("descending");
		expect(await latencyModels()).toEqual(["beta", "alpha", "gamma"]);
		expect(search().get("latency")).toBe("p95.desc");
		expect(search().get("window")).toBe("7d");
	});

	it("keeps the sort when a source is picked", async () => {
		render(<App loadDay={neverLoadDay} save={noSave} load={load} />);
		fireEvent.click(
			within(await sessionTokens()).getByRole("button", { name: "Tokens" }),
		);
		fireEvent.click(await screen.findByRole("button", { name: "Codex" }));
		expect((await sessionTokens()).getAttribute("aria-sort")).toBe(
			"descending",
		);
		expect(await sessionProjects()).toEqual(["lib", "app"]);
		expect(search().get("sessions")).toBe("tokens.desc");
		expect(search().get("source")).toBe("codex");
	});

	it("keeps two tables' sorts at once", async () => {
		render(<App loadDay={neverLoadDay} save={noSave} load={load} />);
		fireEvent.click(
			within(await sessionTokens()).getByRole("button", { name: "Tokens" }),
		);
		fireEvent.click(
			within(await latencyP95()).getByRole("button", { name: "p95" }),
		);
		expect(search().get("sessions")).toBe("tokens.desc");
		expect(search().get("latency")).toBe("p95.desc");
		fireEvent.click(screen.getByRole("button", { name: "90 days" }));
		expect((await sessionTokens()).getAttribute("aria-sort")).toBe(
			"descending",
		);
		expect((await latencyP95()).getAttribute("aria-sort")).toBe("descending");
		expect(await sessionProjects()).toEqual(["lib", "app"]);
		expect(await latencyModels()).toEqual(["beta", "alpha", "gamma"]);
		expect(search().get("sessions")).toBe("tokens.desc");
		expect(search().get("latency")).toBe("p95.desc");
		expect(search().get("window")).toBe("90d");
	});

	it("opens on the sort the address names, so a reload keeps it", async () => {
		window.history.replaceState(
			null,
			"",
			"/?latency=p95.asc&sessions=tokens.desc",
		);
		render(<App loadDay={neverLoadDay} save={noSave} load={load} />);
		expect(await latencyModels()).toEqual(["gamma", "alpha", "beta"]);
		expect((await latencyP95()).getAttribute("aria-sort")).toBe("ascending");
		expect(await sessionProjects()).toEqual(["lib", "app"]);
	});

	it("a press replaces the history entry, so a window pick then Back returns to the entry that holds the sort", async () => {
		render(<App loadDay={neverLoadDay} save={noSave} load={load} />);
		await sessionsRegion();
		const entries = window.history.length;
		fireEvent.click(
			within(await sessionTokens()).getByRole("button", { name: "Tokens" }),
		);
		expect(window.history.length).toBe(entries);
		fireEvent.click(screen.getByRole("button", { name: "7 days" }));
		await sessionsRegion();
		expect(window.history.length).toBe(entries + 1);
		await act(async () => {
			window.history.back();
		});
		await waitFor(() => expect(pressed("30 days")).toBe("true"));
		expect((await sessionTokens()).getAttribute("aria-sort")).toBe(
			"descending",
		);
		expect(window.location.search).toBe("?sessions=tokens.desc");
		await act(async () => {
			window.history.forward();
		});
		await waitFor(() => expect(pressed("7 days")).toBe("true"));
		expect((await sessionTokens()).getAttribute("aria-sort")).toBe(
			"descending",
		);
		expect(window.location.search).toBe("?sessions=tokens.desc&window=7d");
	});

	it("keeps the sort through a live refresh, whose new payload arrives in the sorted order", async () => {
		const fake = fakePollEnv();
		let generation = 1;
		let version: UsageVersion = {
			newest: { claude: "t1" },
			skipped: 0,
			total: 1,
		};
		// The refreshed payload holds a fourth model, slower than any other.
		const refreshing = async (
			window: WindowSelection,
			source: string | null,
		) => {
			const base = tables(window, source);
			if (generation === 1) return base;
			return {
				...base,
				latency: {
					...base.latency,
					byModel: [
						...base.latency.byModel,
						{
							provider: "p",
							model: "delta",
							responses: 1,
							p50: 500,
							p95: 20_000,
							p99: 20_000,
						},
					],
				},
			};
		};
		render(
			<App
				loadDay={neverLoadDay}
				save={noSave}
				load={refreshing}
				live={{ loadVersion: async () => ({ ...version }), env: fake.env }}
			/>,
		);
		fireEvent.click(
			within(await latencyP95()).getByRole("button", { name: "p95" }),
		);
		expect(await latencyModels()).toEqual(["beta", "alpha", "gamma"]);
		await act(async () => {});
		generation = 2;
		version = { newest: { claude: "t2" }, skipped: 0, total: 1 };
		await act(async () => {
			fake.tick();
		});
		await waitFor(async () =>
			expect(await latencyModels()).toEqual([
				"delta",
				"beta",
				"alpha",
				"gamma",
			]),
		);
		expect((await latencyP95()).getAttribute("aria-sort")).toBe("descending");
	});

	it("reads a column it does not know as the default order, with no header sorted, and does not throw", async () => {
		window.history.replaceState(null, "", "/?sessions=bogus.up");
		render(<App loadDay={neverLoadDay} save={noSave} load={load} />);
		expect(await sessionProjects()).toEqual(["app", "lib"]);
		for (const cell of (await sessionsRegion()).getAllByRole("columnheader")) {
			expect(cell.getAttribute("aria-sort")).toBeNull();
		}
		expect(window.location.search).toBe("?sessions=bogus.up");
	});
});

// The tab's title (myusage-gow.84): the window's notional cost, the window and the source, so a
// pinned tab or two tabs on different windows read differently. "my-usage" whenever no answer is on show.
describe("App: the page title", () => {
	const clock = () => new Date(2026, 2, 15, 13);

	it("is the page's name while the first answer loads, then names the cost and window", async () => {
		let resolve: (payload: UsagePayload) => void = () => {};
		const pending = new Promise<UsagePayload>((r) => {
			resolve = r;
		});
		document.title = "left over";
		render(<App loadDay={neverLoadDay} save={noSave} load={() => pending} />);
		expect(document.title).toBe("my-usage");
		resolve(PAYLOAD);
		await kpiCost("$1.25");
		expect(document.title).toBe("$1.25 · Last 30 days - my-usage");
	});

	it("follows a window pick, and is the page's name while the new window loads", async () => {
		let release: () => void = () => {};
		const held = new Promise<void>((r) => {
			release = r;
		});
		const load = async (window: WindowSelection) => {
			if (window === "7d") await held;
			return payloadFor(window, costFor(window));
		};
		render(<App loadDay={neverLoadDay} save={noSave} load={load} />);
		await kpiCost("$30.00");
		expect(document.title).toBe("$30.00 · Last 30 days - my-usage");
		fireEvent.click(screen.getByRole("button", { name: "7 days" }));
		await waitFor(() => expect(document.title).toBe("my-usage"));
		release();
		await kpiCost("$7.00");
		expect(document.title).toBe("$7.00 · Last 7 days - my-usage");
	});

	it("follows a source pick, naming the source", async () => {
		const { load } = sourceLoad();
		render(<App loadDay={neverLoadDay} save={noSave} load={load} />);
		await kpiCost("$10.00");
		expect(document.title).toBe("$10.00 · Last 30 days - my-usage");
		fireEvent.click(screen.getByRole("button", { name: "Claude Code" }));
		await kpiCost("$6.00");
		expect(document.title).toBe(
			"$6.00 · Last 30 days · Claude Code - my-usage",
		);
		fireEvent.click(screen.getByRole("button", { name: "All" }));
		await kpiCost("$10.00");
		expect(document.title).toBe("$10.00 · Last 30 days - my-usage");
	});

	it("names a custom range by its two days", async () => {
		window.history.replaceState(
			null,
			"",
			"/?window=custom&from=2026-03-01&to=2026-03-10",
		);
		const { load } = recordingLoad();
		render(
			<App loadDay={neverLoadDay} save={noSave} load={load} now={clock} />,
		);
		await kpiCost("$11.00");
		expect(document.title).toBe("$11.00 · 2026-03-01 to 2026-03-10 - my-usage");
	});

	it("is the page's name when a load fails, not the last answer's", async () => {
		const load = async (window: WindowSelection) => {
			if (window === "7d") throw new Error("couldn't load (HTTP 500)");
			return payloadFor(window, costFor(window));
		};
		render(<App loadDay={neverLoadDay} save={noSave} load={load} />);
		await kpiCost("$30.00");
		expect(document.title).toBe("$30.00 · Last 30 days - my-usage");
		fireEvent.click(screen.getByRole("button", { name: "7 days" }));
		await screen.findByRole("alert");
		expect(document.title).toBe("my-usage");
	});

	it("is the page's name for a date range which cannot be read, once an answer was on show", async () => {
		window.history.replaceState(
			null,
			"",
			"/?window=custom&from=2026-03-10&to=2026-03-01",
		);
		const { requested, load } = recordingLoad();
		render(
			<App loadDay={neverLoadDay} save={noSave} load={load} now={clock} />,
		);
		await screen.findByRole("alert");
		expect(requested).toEqual([]);
		fireEvent.click(screen.getByRole("button", { name: "30 days" }));
		await kpiCost("$30.00");
		expect(document.title).toBe("$30.00 · Last 30 days - my-usage");
		await act(async () => {
			window.history.back();
		});
		await screen.findByRole("alert");
		expect(document.title).toBe("my-usage");
	});
});

describe("App: the source filter", () => {
	it("offers All and each source present, in the page's order, with All selected by default", async () => {
		const { requested, load } = sourceLoad();
		render(<App loadDay={neverLoadDay} save={noSave} load={load} />);
		await kpiCost("$10.00");
		expect(sourceButtons()).toEqual([
			"All",
			"opencode",
			"Claude Code",
			"Codex",
		]);
		expect(pressed("All")).toBe("true");
		expect(pressed("Claude Code")).toBe("false");
		expect(requested).toEqual([["30d", null]]);
	});

	it("offers nothing to choose between when there is one source, or none", async () => {
		for (const sources of [["claude"], []]) {
			const { load } = sourceLoad(sources);
			const { unmount } = render(
				<App loadDay={neverLoadDay} save={noSave} load={load} />,
			);
			await kpiCost("$10.00");
			expect(screen.queryByRole("group", { name: "Source" })).toBeNull();
			unmount();
		}
	});

	it("has no source picker while the first load is still out, and the window picker is there", async () => {
		render(
			<App
				loadDay={neverLoadDay}
				save={noSave}
				load={() => new Promise(() => {})}
			/>,
		);
		expect(screen.queryByRole("group", { name: "Source" })).toBeNull();
		expect(screen.getByRole("group", { name: "Time window" })).toBeTruthy();
	});

	it("starts on the source named in the URL, so a reload keeps it", async () => {
		window.history.replaceState(null, "", "/?source=claude");
		const { requested, load } = sourceLoad();
		render(<App loadDay={neverLoadDay} save={noSave} load={load} />);
		await kpiCost("$6.00");
		expect(requested).toEqual([["30d", "claude"]]);
		expect(pressed("Claude Code")).toBe("true");
		expect(pressed("All")).toBe("false");
	});

	it("lists a day's responses for the source on show: the day is asked for with it", async () => {
		window.history.replaceState(null, "", "/?source=claude&day=2026-09-01");
		const { load } = sourceLoad();
		const asked: [string, string | null][] = [];
		render(
			<App
				save={noSave}
				load={load}
				loadDay={async (day, source): Promise<DayResponses> => {
					asked.push([day, source]);
					return { day, total: 0, responses: [] };
				}}
			/>,
		);
		await screen.findByText("No responses on this day.");
		expect(asked).toEqual([["2026-09-01", "claude"]]);
	});

	it("asks the open day's list again for the source switched to, and never shows the old source's rows", async () => {
		window.history.replaceState(null, "", "/?source=claude&day=2026-09-01");
		const { load } = sourceLoad();
		const asked: [string, string | null][] = [];
		let settleOpencode: (answer: DayResponses) => void = () => {};
		const loadDay = (day: string, source: string | null) => {
			asked.push([day, source]);
			if (source === "opencode") {
				return new Promise<DayResponses>((resolve) => {
					settleOpencode = resolve;
				});
			}
			return Promise.resolve<DayResponses>({
				day,
				total: 1,
				responses: [
					{
						time: new Date(2026, 8, 1, 10, 0, 0).toISOString(),
						source: "claude",
						provider: "p",
						model: "claude-only-model",
						input: 1,
						cacheRead: 2,
						cacheWrite: 3,
						output: 4,
						reasoning: 0,
						cost: 0.5,
						tools: null,
						stopReason: null,
						responseMs: null,
					},
				],
			});
		};
		render(<App save={noSave} load={load} loadDay={loadDay} />);
		await screen.findByText("p/claude-only-model");
		fireEvent.click(screen.getByRole("button", { name: "opencode" }));
		await kpiCost("$1.00");
		expect(asked).toEqual([
			["2026-09-01", "claude"],
			["2026-09-01", "opencode"],
		]);
		expect(screen.queryByText("p/claude-only-model")).toBeNull();
		settleOpencode({
			day: "2026-09-01",
			total: 1,
			responses: [
				{
					time: new Date(2026, 8, 1, 11, 0, 0).toISOString(),
					source: "opencode",
					provider: "p",
					model: "opencode-only-model",
					input: 1,
					cacheRead: 2,
					cacheWrite: 3,
					output: 4,
					reasoning: 0,
					cost: 0.5,
					tools: null,
					stopReason: null,
					responseMs: null,
				},
			],
		});
		await screen.findByText("p/opencode-only-model");
		expect(screen.queryByText("p/claude-only-model")).toBeNull();
		expect(asked).toHaveLength(2);
	});

	it("a source that isn't there falls back to All in the picker", async () => {
		window.history.replaceState(null, "", "/?source=nonesuch");
		const { requested, load } = sourceLoad();
		render(<App loadDay={neverLoadDay} save={noSave} load={load} />);
		// The picker is there once the payload (and so the list of sources) has arrived.
		await screen.findByRole("group", { name: "Source" });
		expect(requested).toEqual([["30d", "nonesuch"]]);
		expect(pressed("All")).toBe("true");
		expect(pressed("Claude Code")).toBe("false");
		expect(sourceButtons()).toEqual([
			"All",
			"opencode",
			"Claude Code",
			"Codex",
		]);
	});

	it("a source far longer than any name is All, and is never sent to the server", async () => {
		window.history.replaceState(null, "", `/?source=${"x".repeat(20000)}`);
		const { requested, load } = sourceLoad();
		render(<App loadDay={neverLoadDay} save={noSave} load={load} />);
		await kpiCost("$10.00");
		expect(requested).toEqual([["30d", null]]);
		expect(pressed("All")).toBe("true");
		expect(sourceButtons()).toEqual([
			"All",
			"opencode",
			"Claude Code",
			"Codex",
		]);
	});

	it("choosing a source refetches it, updates the URL, and every section follows", async () => {
		const { requested, load } = sourceLoad();
		render(<App loadDay={neverLoadDay} save={noSave} load={load} />);
		await kpiCost("$10.00");

		fireEvent.click(screen.getByRole("button", { name: "Codex" }));
		await kpiCost("$3.00");
		expect(requested).toEqual([
			["30d", null],
			["30d", "codex"],
		]);
		expect(window.location.search).toBe("?source=codex");
		expect(pressed("Codex")).toBe("true");
		expect(pressed("All")).toBe("false");
		// The picker still offers the others, though the payload is Codex's alone.
		expect(sourceButtons()).toEqual([
			"All",
			"opencode",
			"Claude Code",
			"Codex",
		]);
		const chart = screen.getByRole("region", { name: "Daily Cost" });
		expect(chart.textContent).toContain("$3.00");
		const table = within(
			screen.getByRole("region", { name: "By model" }),
		).getByRole("table");
		expect(table.textContent).toContain("$3.00");
	});

	it("All puts the parameter away again, and keeps the other ones", async () => {
		window.history.replaceState(null, "", "/?window=7d&source=claude&keep=1");
		const { requested, load } = sourceLoad();
		render(<App loadDay={neverLoadDay} save={noSave} load={load} />);
		await kpiCost("$6.00");
		fireEvent.click(screen.getByRole("button", { name: "All" }));
		await kpiCost("$10.00");
		expect(requested).toEqual([
			["7d", "claude"],
			["7d", null],
		]);
		expect(window.location.search).toBe("?window=7d&keep=1");
	});

	it("keeps the source when the window changes, and the window when the source does", async () => {
		const { requested, load } = sourceLoad();
		render(<App loadDay={neverLoadDay} save={noSave} load={load} />);
		await kpiCost("$10.00");
		fireEvent.click(screen.getByRole("button", { name: "Claude Code" }));
		await kpiCost("$6.00");
		fireEvent.click(screen.getByRole("button", { name: "7 days" }));
		await waitFor(() => expect(requested).toHaveLength(3));
		await kpiCost("$6.00");
		expect(requested).toEqual([
			["30d", null],
			["30d", "claude"],
			["7d", "claude"],
		]);
		expect(window.location.search).toBe("?source=claude&window=7d");
		fireEvent.click(screen.getByRole("button", { name: "opencode" }));
		await kpiCost("$1.00");
		expect(window.location.search).toBe("?source=opencode&window=7d");
		expect(requested.at(-1)).toEqual(["7d", "opencode"]);
	});

	it("clicking the source that is already selected neither refetches nor adds a history entry", async () => {
		const { requested, load } = sourceLoad();
		render(<App loadDay={neverLoadDay} save={noSave} load={load} />);
		await kpiCost("$10.00");
		const entries = window.history.length;
		fireEvent.click(screen.getByRole("button", { name: "All" }));
		expect(window.history.length).toBe(entries);
		expect(requested).toEqual([["30d", null]]);
	});

	it("keeps the picker on screen while another source loads", async () => {
		let release: (p: UsagePayload) => void = () => {};
		const load = (window: WindowSelection, source: string | null) =>
			source === "codex"
				? new Promise<UsagePayload>((r) => {
						release = r;
					})
				: Promise.resolve(payloadForSource(window, source));
		render(<App loadDay={neverLoadDay} save={noSave} load={load} />);
		await kpiCost("$10.00");
		fireEvent.click(screen.getByRole("button", { name: "Codex" }));
		expect(await screen.findByLabelText("Loading usage")).toBeTruthy();
		expect(pressed("Codex")).toBe("true");
		await act(async () => release(payloadForSource("30d", "codex")));
		await kpiCost("$3.00");
	});

	it("follows the browser's back button between sources", async () => {
		const { requested, load } = sourceLoad();
		render(<App loadDay={neverLoadDay} save={noSave} load={load} />);
		await kpiCost("$10.00");
		fireEvent.click(screen.getByRole("button", { name: "Claude Code" }));
		await kpiCost("$6.00");
		await act(async () => {
			window.history.back();
		});
		await waitFor(() => expect(pressed("All")).toBe("true"));
		await kpiCost("$10.00");
		expect(requested).toEqual([
			["30d", null],
			["30d", "claude"],
			["30d", null],
		]);
	});

	it("an open day drawer stays open when the source picked still has its day", async () => {
		const { load } = sourceLoad();
		render(<App loadDay={neverLoadDay} save={noSave} load={load} />);
		await kpiCost("$10.00");
		fireEvent.change(screen.getByLabelText("Jump to day"), {
			target: { value: "2026-09-01" },
		});
		expect(
			screen.getByRole("dialog", { name: "Usage on 2026-09-01" }),
		).toBeTruthy();
		fireEvent.click(screen.getByRole("button", { name: "Codex" }));
		await kpiCost("$3.00");
		expect(
			screen.getByRole("dialog", { name: "Usage on 2026-09-01" }),
		).toBeTruthy();
	});

	it("Back from a source that lacks the open day lands on the day's entry with its drawer open", async () => {
		// All sources have 2026-09-01, Codex only 2026-09-02.
		const load = async (selection: WindowSelection, source: string | null) => {
			const payload = payloadForSource(selection, source);
			return source === "codex"
				? {
						...payload,
						days: payload.days.map((d) => ({ ...d, day: "2026-09-02" })),
					}
				: payload;
		};
		render(<App loadDay={neverLoadDay} save={noSave} load={load} />);
		await kpiCost("$10.00");
		fireEvent.change(screen.getByLabelText("Jump to day"), {
			target: { value: "2026-09-01" },
		});
		expect(window.location.search).toBe("?day=2026-09-01");
		fireEvent.click(screen.getByRole("button", { name: "Codex" }));
		await kpiCost("$3.00");
		expect(screen.queryByRole("dialog")).toBeNull();
		expect(window.location.search).toBe("?source=codex");

		await act(async () => {
			window.history.back();
		});
		await kpiCost("$10.00");
		expect(window.location.search).toBe("?day=2026-09-01");
		expect(
			screen.getByRole("dialog", { name: "Usage on 2026-09-01" }),
		).toBeTruthy();
	});

	it("By source on the Daily Cost chart stacks the payload's sources", async () => {
		const { load } = sourceLoad();
		render(<App loadDay={neverLoadDay} save={noSave} load={load} />);
		await kpiCost("$10.00");
		const chart = screen.getByRole("region", { name: "Daily Cost" });
		fireEvent.click(within(chart).getByRole("button", { name: "By source" }));
		const legend = within(chart).getByRole("list", { name: "Legend" });
		expect(
			within(legend)
				.getAllByRole("listitem")
				.map((li) => li.textContent),
		).toEqual(["Claude Code", "Codex"]);
	});

	it("names the source in the CSV download when one is chosen", async () => {
		const saved: string[] = [];
		const { load } = sourceLoad();
		render(
			<App
				loadDay={neverLoadDay}
				save={(filename) => saved.push(filename)}
				load={load}
			/>,
		);
		await kpiCost("$10.00");
		fireEvent.click(screen.getByRole("button", { name: "Download CSV" }));
		fireEvent.click(screen.getByRole("button", { name: "Claude Code" }));
		await kpiCost("$6.00");
		fireEvent.click(screen.getByRole("button", { name: "Download CSV" }));
		expect(saved).toEqual([
			"my-usage-30d-2026-09-01-to-2026-09-01.csv",
			"my-usage-30d-claude-2026-09-01-to-2026-09-01.csv",
		]);
	});

	it("a failed load for a source shows the error, and All can be picked again", async () => {
		const load = (window: WindowSelection, source: string | null) =>
			source === "codex"
				? Promise.reject(new Error("couldn't load (HTTP 500)"))
				: Promise.resolve(payloadForSource(window, source));
		render(<App loadDay={neverLoadDay} save={noSave} load={load} />);
		await kpiCost("$10.00");
		fireEvent.click(screen.getByRole("button", { name: "Codex" }));
		expect((await screen.findByRole("alert")).textContent).toContain(
			"HTTP 500",
		);
		fireEvent.click(screen.getByRole("button", { name: "All" }));
		await kpiCost("$10.00");
		expect(screen.queryByRole("alert")).toBeNull();
	});
});

// Custom date range (myusage-gow.27): a Custom choice in the picker that opens a start and an end
// date, kept in the URL like the fixed windows, with a bad range explained beside the fields.
describe("App: the custom date range", () => {
	const clock = () => new Date(2026, 2, 15, 13);

	/** A load that records each request; a custom range's payload costs $11 (so it can be told apart). */
	function rangeLoad() {
		const requested: WindowSelection[] = [];
		const load = async (window: WindowSelection) => {
			requested.push(window);
			return payloadFor(window, costFor(window));
		};
		return { requested, load };
	}

	const startField = () => screen.getByLabelText("Start date");
	const endField = () => screen.getByLabelText("End date");
	const fill = (from: string, to: string) => {
		fireEvent.change(startField(), { target: { value: from } });
		fireEvent.change(endField(), { target: { value: to } });
	};
	const apply = () =>
		fireEvent.click(screen.getByRole("button", { name: "Apply" }));
	const open = () =>
		fireEvent.click(screen.getByRole("button", { name: "Custom" }));
	const inline = () => screen.getByRole("alert").textContent ?? "";
	const announced = () =>
		document.querySelector("[aria-live]")?.textContent ?? "";

	it("opens a start and an end date on Custom without asking for any data yet", async () => {
		const { requested, load } = rangeLoad();
		render(
			<App loadDay={neverLoadDay} save={noSave} load={load} now={clock} />,
		);
		await screen.findByRole("region", { name: "Notional Cost" });
		expect(screen.queryByLabelText("Start date")).toBeNull();
		open();
		expect(startField()).toBeTruthy();
		expect(endField()).toBeTruthy();
		expect(screen.queryByRole("alert")).toBeNull();
		expect(requested).toEqual(["30d"]);
		expect(window.location.search).toBe("");
	});

	it.each<[string, string, string]>([
		["Month to date", "2026-03-01", "2026-03-15"],
		["7 days", "2026-03-09", "2026-03-15"],
		["Today", "2026-03-15", "2026-03-15"],
		["Last month", "2026-02-01", "2026-02-28"],
	])(
		"opens on the days of %s when Custom is pressed from it",
		async (button, from, to) => {
			const { requested, load } = rangeLoad();
			render(
				<App loadDay={neverLoadDay} save={noSave} load={load} now={clock} />,
			);
			await screen.findByRole("region", { name: "Notional Cost" });
			fireEvent.click(screen.getByRole("button", { name: button }));
			await waitFor(() => expect(pressed(button)).toBe("true"));
			await screen.findByRole("region", { name: "Notional Cost" });
			const before = requested.length;
			const cost = screen.getByRole("region", {
				name: "Notional Cost",
			}).textContent;
			open();
			expect((startField() as HTMLInputElement).value).toBe(from);
			expect((endField() as HTMLInputElement).value).toBe(to);
			// Nothing changes and nothing is asked for until Apply.
			expect(requested.length).toBe(before);
			expect(
				screen.getByRole("region", { name: "Notional Cost" }).textContent,
			).toBe(cost);
			expect(screen.queryByRole("alert")).toBeNull();
		},
	);

	it("opens on the default 30 days' own days when the page is showing them", async () => {
		const { load } = rangeLoad();
		render(
			<App loadDay={neverLoadDay} save={noSave} load={load} now={clock} />,
		);
		await screen.findByRole("region", { name: "Notional Cost" });
		open();
		expect((startField() as HTMLInputElement).value).toBe("2026-02-14");
		expect((endField() as HTMLInputElement).value).toBe("2026-03-15");
	});

	it("applies the prefilled days untouched as the custom range", async () => {
		const { requested, load } = rangeLoad();
		render(
			<App loadDay={neverLoadDay} save={noSave} load={load} now={clock} />,
		);
		await screen.findByRole("region", { name: "Notional Cost" });
		fireEvent.click(screen.getByRole("button", { name: "7 days" }));
		await waitFor(() => expect(requested).toContain("7d"));
		open();
		apply();
		await kpiCost("$11.00");
		expect(requested.at(-1)).toEqual({ from: "2026-03-09", to: "2026-03-15" });
	});

	it("stops both pickers at today, and the end's at the start", async () => {
		const { load } = rangeLoad();
		render(
			<App loadDay={neverLoadDay} save={noSave} load={load} now={clock} />,
		);
		await screen.findByRole("region", { name: "Notional Cost" });
		open();
		expect(startField().getAttribute("max")).toBe("2026-03-15");
		expect(endField().getAttribute("max")).toBe("2026-03-15");
		expect(startField().getAttribute("min")).toBeNull();
		expect(endField().getAttribute("min")).toBe("2026-02-14");
		fireEvent.change(startField(), { target: { value: "2026-03-05" } });
		expect(endField().getAttribute("min")).toBe("2026-03-05");
		fireEvent.change(startField(), { target: { value: "" } });
		expect(endField().getAttribute("min")).toBeNull();
	});

	it("stops the pickers at the local day: late on the 14th west of UTC it is the 15th in UTC", async () => {
		vi.stubEnv("TZ", "Pacific/Pago_Pago");
		try {
			const late = () => new Date(2026, 2, 14, 23, 30);
			expect(late().toISOString().slice(0, 10)).toBe("2026-03-15");
			const { load } = rangeLoad();
			render(
				<App loadDay={neverLoadDay} save={noSave} load={load} now={late} />,
			);
			await screen.findByRole("region", { name: "Notional Cost" });
			open();
			expect(startField().getAttribute("max")).toBe("2026-03-14");
			expect(endField().getAttribute("max")).toBe("2026-03-14");
			expect((endField() as HTMLInputElement).value).toBe("2026-03-14");
		} finally {
			vi.unstubAllEnvs();
		}
	});

	it("applying a good range loads it, keeps it in the URL, and every section names it", async () => {
		const { requested, load } = rangeLoad();
		render(
			<App loadDay={neverLoadDay} save={noSave} load={load} now={clock} />,
		);
		await screen.findByRole("region", { name: "Notional Cost" });
		open();
		fill("2026-03-01", "2026-03-10");
		apply();
		await kpiCost("$11.00");
		expect(requested).toEqual([
			"30d",
			{ from: "2026-03-01", to: "2026-03-10" },
		]);
		expect(new URLSearchParams(window.location.search).get("window")).toBe(
			"custom",
		);
		expect(new URLSearchParams(window.location.search).get("from")).toBe(
			"2026-03-01",
		);
		expect(new URLSearchParams(window.location.search).get("to")).toBe(
			"2026-03-10",
		);
		expect(pressed("Custom")).toBe("true");
		expect(pressed("30 days")).toBe("false");
		const kpi = screen.getByRole("region", { name: "Notional Cost" });
		expect(kpi.textContent).toContain("2026-03-01 to 2026-03-10");
		const chart = screen.getByRole("region", { name: "Daily Cost" });
		expect(chart.textContent).toContain("2026-03-01 to 2026-03-10");
		expect(chart.textContent).not.toMatch(/Last \d+ days/);
		expect(screen.queryByRole("alert")).toBeNull();
	});

	it("accepts a one-day range and a range ending today", async () => {
		const { requested, load } = rangeLoad();
		render(
			<App loadDay={neverLoadDay} save={noSave} load={load} now={clock} />,
		);
		await screen.findByRole("region", { name: "Notional Cost" });
		open();
		fill("2026-03-15", "2026-03-15");
		apply();
		await kpiCost("$11.00");
		expect(requested.at(-1)).toEqual({ from: "2026-03-15", to: "2026-03-15" });
		// A whole chosen day is compared with the whole day before it, not Today's part of one.
		const badge = within(
			screen.getByRole("region", { name: "Notional Cost" }),
		).getByRole("img");
		expect(badge.getAttribute("aria-label")).toMatch(
			/ versus the previous day$/,
		);
		expect(badge.textContent).toContain("vs previous day");
	});

	it("starts on the range named in the URL, with the fields filled in, so a reload keeps it", async () => {
		window.history.replaceState(
			null,
			"",
			"/?window=custom&from=2026-03-01&to=2026-03-10",
		);
		const { requested, load } = rangeLoad();
		render(
			<App loadDay={neverLoadDay} save={noSave} load={load} now={clock} />,
		);
		await kpiCost("$11.00");
		expect(requested).toEqual([{ from: "2026-03-01", to: "2026-03-10" }]);
		expect(pressed("Custom")).toBe("true");
		expect((startField() as HTMLInputElement).value).toBe("2026-03-01");
		expect((endField() as HTMLInputElement).value).toBe("2026-03-10");
	});

	it.each([
		["an end before the start", "2026-03-10", "2026-03-01", /before/i],
		["more than a year", "2025-03-14", "2026-03-15", /year/i],
		["an end in the future", "2026-03-10", "2026-03-16", /future/i],
		["no start", "", "2026-03-10", /start/i],
		["no end", "2026-03-01", "", /end/i],
	])("explains %s inline and loads nothing", async (_name, from, to, why) => {
		const { requested, load } = rangeLoad();
		render(
			<App loadDay={neverLoadDay} save={noSave} load={load} now={clock} />,
		);
		await screen.findByRole("region", { name: "Notional Cost" });
		const entries = window.history.length;
		open();
		fill(from, to);
		apply();
		expect(inline()).toMatch(why);
		expect(requested).toEqual(["30d"]);
		expect(window.location.search).toBe("");
		expect(window.history.length).toBe(entries);
		expect(pressed("30 days")).toBe("true");
		// What was typed stays, to be fixed in place.
		expect((startField() as HTMLInputElement).value).toBe(from);
		expect((endField() as HTMLInputElement).value).toBe(to);
	});

	it("takes the explanation away once the range is fixed and applied", async () => {
		const { requested, load } = rangeLoad();
		render(
			<App loadDay={neverLoadDay} save={noSave} load={load} now={clock} />,
		);
		await screen.findByRole("region", { name: "Notional Cost" });
		open();
		fill("2026-03-10", "2026-03-01");
		apply();
		expect(inline()).toMatch(/before/i);
		fill("2026-03-01", "2026-03-10");
		apply();
		await kpiCost("$11.00");
		expect(screen.queryByRole("alert")).toBeNull();
		expect(requested).toEqual([
			"30d",
			{ from: "2026-03-01", to: "2026-03-10" },
		]);
	});

	it("explains a bad range in the URL beside its fields, loads nothing, and recovers when fixed", async () => {
		window.history.replaceState(
			null,
			"",
			"/?window=custom&from=2026-03-10&to=2026-03-01",
		);
		const { requested, load } = rangeLoad();
		render(
			<App loadDay={neverLoadDay} save={noSave} load={load} now={clock} />,
		);
		expect(inline()).toMatch(/before/i);
		// Nothing is coming, so nothing says it is: no skeleton, no busy region, no announcement.
		expect(screen.queryByLabelText("Loading usage")).toBeNull();
		expect(document.querySelector("[aria-busy='true']")).toBeNull();
		expect(announced()).toBe("");
		expect(pressed("Custom")).toBe("true");
		expect(pressed("30 days")).toBe("false");
		expect((startField() as HTMLInputElement).value).toBe("2026-03-10");
		expect((endField() as HTMLInputElement).value).toBe("2026-03-01");
		expect(requested).toEqual([]);
		fill("2026-03-01", "2026-03-10");
		apply();
		await kpiCost("$11.00");
		expect(requested).toEqual([{ from: "2026-03-01", to: "2026-03-10" }]);
		expect(screen.queryByRole("alert")).toBeNull();
	});

	it("choosing a fixed window after a range refetches it and drops the range from the URL", async () => {
		window.history.replaceState(
			null,
			"",
			"/?keep=1&window=custom&from=2026-03-01&to=2026-03-10",
		);
		const { requested, load } = rangeLoad();
		render(
			<App loadDay={neverLoadDay} save={noSave} load={load} now={clock} />,
		);
		await kpiCost("$11.00");
		fireEvent.click(screen.getByRole("button", { name: "7 days" }));
		await kpiCost("$7.00");
		expect(requested).toEqual([{ from: "2026-03-01", to: "2026-03-10" }, "7d"]);
		expect(
			Object.fromEntries(new URLSearchParams(window.location.search)),
		).toEqual({ keep: "1", window: "7d" });
		expect(pressed("Custom")).toBe("false");
		expect(screen.queryByLabelText("Start date")).toBeNull();
	});

	it("the back button returns to the range", async () => {
		const { requested, load } = rangeLoad();
		render(
			<App loadDay={neverLoadDay} save={noSave} load={load} now={clock} />,
		);
		await screen.findByRole("region", { name: "Notional Cost" });
		open();
		fill("2026-03-01", "2026-03-10");
		apply();
		await kpiCost("$11.00");
		fireEvent.click(screen.getByRole("button", { name: "7 days" }));
		await kpiCost("$7.00");
		await act(async () => {
			window.history.back();
		});
		await waitFor(() => expect(pressed("Custom")).toBe("true"));
		await kpiCost("$11.00");
		expect(requested.at(-1)).toEqual({ from: "2026-03-01", to: "2026-03-10" });
		expect(pressed("Custom")).toBe("true");
	});

	it("back from an applied range reaches the window before it, and forward brings the range back with its fields filled", async () => {
		const { requested, load } = rangeLoad();
		render(
			<App loadDay={neverLoadDay} save={noSave} load={load} now={clock} />,
		);
		await kpiCost("$30.00");
		open();
		fill("2026-03-01", "2026-03-10");
		apply();
		await kpiCost("$11.00");
		await act(async () => {
			window.history.back();
		});
		await kpiCost("$30.00");
		expect(pressed("30 days")).toBe("true");
		expect(pressed("Custom")).toBe("false");
		expect(screen.queryByLabelText("Start date")).toBeNull();
		expect(window.location.search).toBe("");
		await act(async () => {
			window.history.forward();
		});
		await kpiCost("$11.00");
		expect(pressed("Custom")).toBe("true");
		expect((startField() as HTMLInputElement).value).toBe("2026-03-01");
		expect((endField() as HTMLInputElement).value).toBe("2026-03-10");
		expect(requested).toEqual([
			"30d",
			{ from: "2026-03-01", to: "2026-03-10" },
			"30d",
			{ from: "2026-03-01", to: "2026-03-10" },
		]);
	});

	it("applying the range that is already applied neither refetches nor adds a history entry", async () => {
		const { requested, load } = rangeLoad();
		render(
			<App loadDay={neverLoadDay} save={noSave} load={load} now={clock} />,
		);
		await screen.findByRole("region", { name: "Notional Cost" });
		open();
		fill("2026-03-01", "2026-03-10");
		apply();
		await kpiCost("$11.00");
		const entries = window.history.length;
		apply();
		await act(async () => {});
		expect(requested).toHaveLength(2);
		expect(window.history.length).toBe(entries);
		expect(screen.queryByLabelText("Loading usage")).toBeNull();
		expect(screen.getByRole("region", { name: "Notional Cost" })).toBeTruthy();
	});

	it("applying a second range replaces the first, and back returns to the first with its dates in the fields", async () => {
		const { requested, load } = rangeLoad();
		render(
			<App loadDay={neverLoadDay} save={noSave} load={load} now={clock} />,
		);
		await screen.findByRole("region", { name: "Notional Cost" });
		open();
		fill("2026-03-01", "2026-03-10");
		apply();
		await kpiCost("$11.00");
		fill("2026-03-05", "2026-03-12");
		apply();
		await waitFor(() => expect(requested).toHaveLength(3));
		expect(requested.at(-1)).toEqual({ from: "2026-03-05", to: "2026-03-12" });
		expect(
			Object.fromEntries(new URLSearchParams(window.location.search)),
		).toEqual({ window: "custom", from: "2026-03-05", to: "2026-03-12" });
		await act(async () => {
			window.history.back();
		});
		await waitFor(() => expect(requested).toHaveLength(4));
		expect(requested.at(-1)).toEqual({ from: "2026-03-01", to: "2026-03-10" });
		expect(new URLSearchParams(window.location.search).get("from")).toBe(
			"2026-03-01",
		);
		expect((startField() as HTMLInputElement).value).toBe("2026-03-01");
		expect((endField() as HTMLInputElement).value).toBe("2026-03-10");
		await kpiCost("$11.00");
	});

	it("a history entry that only adds a #hash, then back, asks for nothing again", async () => {
		window.history.replaceState(
			null,
			"",
			"/?window=custom&from=2026-03-01&to=2026-03-10",
		);
		const { requested, load } = rangeLoad();
		render(
			<App loadDay={neverLoadDay} save={noSave} load={load} now={clock} />,
		);
		await kpiCost("$11.00");
		window.history.pushState(null, "", `${window.location.search}#overview`);
		await act(async () => {
			window.history.back();
		});
		await waitFor(() => expect(window.location.hash).toBe(""));
		await act(async () => {});
		expect(requested).toEqual([{ from: "2026-03-01", to: "2026-03-10" }]);
		expect(screen.queryByLabelText("Loading usage")).toBeNull();
		expect(pressed("Custom")).toBe("true");
	});

	it("puts the opened fields away when a fixed window is picked without applying a range", async () => {
		const { requested, load } = rangeLoad();
		render(
			<App loadDay={neverLoadDay} save={noSave} load={load} now={clock} />,
		);
		await kpiCost("$30.00");
		// The window that is already selected: nothing changes but the fields.
		open();
		expect(startField()).toBeTruthy();
		fireEvent.click(screen.getByRole("button", { name: "30 days" }));
		expect(screen.queryByLabelText("Start date")).toBeNull();
		expect(pressed("30 days")).toBe("true");
		// Another one.
		open();
		fireEvent.click(screen.getByRole("button", { name: "7 days" }));
		expect(screen.queryByLabelText("Start date")).toBeNull();
		await kpiCost("$7.00");
		expect(requested).toEqual(["30d", "7d"]);
	});

	it("a new refusal replaces the explanation the URL's range came with", async () => {
		window.history.replaceState(
			null,
			"",
			"/?window=custom&from=2026-03-10&to=2026-03-01",
		);
		const { requested, load } = rangeLoad();
		render(
			<App loadDay={neverLoadDay} save={noSave} load={load} now={clock} />,
		);
		expect(inline()).toMatch(/before/i);
		fill("2026-03-01", "2026-03-20");
		apply();
		expect(screen.getAllByRole("alert")).toHaveLength(1);
		expect(inline()).toMatch(/future/i);
		expect(inline()).not.toMatch(/before/i);
		expect(requested).toEqual([]);
	});

	it("applying the same range again after a bad one clears the explanation and the marks, with nothing new asked or kept", async () => {
		const { requested, load } = rangeLoad();
		render(
			<App loadDay={neverLoadDay} save={noSave} load={load} now={clock} />,
		);
		await screen.findByRole("region", { name: "Notional Cost" });
		open();
		fill("2026-03-01", "2026-03-10");
		apply();
		await kpiCost("$11.00");
		const entries = window.history.length;
		fill("2026-03-10", "2026-03-01");
		apply();
		expect(inline()).toMatch(/before/i);
		expect(startField().getAttribute("aria-invalid")).toBe("true");
		fill("2026-03-01", "2026-03-10");
		apply();
		await act(async () => {});
		expect(screen.queryByRole("alert")).toBeNull();
		for (const field of [startField(), endField()]) {
			expect(field.getAttribute("aria-invalid")).not.toBe("true");
			expect(field.getAttribute("aria-describedby")).toBeNull();
		}
		expect(requested).toHaveLength(2);
		expect(window.history.length).toBe(entries);
	});

	it("a range whose end was in the future loads once the clock passes midnight, without a second history entry for the same address", async () => {
		window.history.replaceState(
			null,
			"",
			"/?window=custom&from=2026-03-10&to=2026-03-16",
		);
		let today = new Date(2026, 2, 15, 23, 50);
		const { requested, load } = rangeLoad();
		render(
			<App
				loadDay={neverLoadDay}
				save={noSave}
				load={load}
				now={() => today}
			/>,
		);
		expect(inline()).toMatch(/future/i);
		expect(requested).toEqual([]);
		today = new Date(2026, 2, 16, 0, 10);
		const entries = window.history.length;
		const address = window.location.search;
		apply();
		await kpiCost("$11.00");
		expect(requested).toEqual([{ from: "2026-03-10", to: "2026-03-16" }]);
		expect(screen.queryByRole("alert")).toBeNull();
		expect(window.history.length).toBe(entries);
		expect(window.location.search).toBe(address);
	});

	it("Back to the window before closes a half-opened form with its explanation", async () => {
		const { load } = rangeLoad();
		render(
			<App loadDay={neverLoadDay} save={noSave} load={load} now={clock} />,
		);
		await kpiCost("$30.00");
		fireEvent.click(screen.getByRole("button", { name: "7 days" }));
		await kpiCost("$7.00");
		open();
		fill("2026-03-10", "2026-03-01");
		apply();
		expect(inline()).toMatch(/before/i);
		await act(async () => {
			window.history.back();
		});
		await kpiCost("$30.00");
		expect(pressed("30 days")).toBe("true");
		expect(screen.queryByLabelText("Start date")).toBeNull();
		expect(screen.queryByRole("alert")).toBeNull();
	});

	describe("when the server refuses what the page accepted", () => {
		/** The real loader over a fetch that answers a custom range with `status` and `reason`. */
		const refusing =
			(status: number, reason: string) => (selection: WindowSelection) =>
				loadUsage(
					async () =>
						typeof selection === "string"
							? new Response(JSON.stringify(payloadFor(selection, 30)))
							: new Response(reason, { status }),
					selection,
				);

		it("shows the server's reason, and no hint to check the process, for a 400", async () => {
			const reason = "The end date is in the future: pick today or earlier.";
			render(
				<App
					loadDay={neverLoadDay}
					save={noSave}
					load={refusing(400, `${reason}\n`)}
					now={clock}
				/>,
			);
			await kpiCost("$30.00");
			open();
			fill("2026-03-01", "2026-03-10");
			apply();
			const alert = await screen.findByRole("alert");
			expect(alert.textContent).toBe(reason);
			expect(screen.queryByText(/still running/)).toBeNull();
		});

		it("still asks whether the process is running when the server itself failed", async () => {
			render(
				<App
					loadDay={neverLoadDay}
					save={noSave}
					load={refusing(500, "boom")}
					now={clock}
				/>,
			);
			await kpiCost("$30.00");
			open();
			fill("2026-03-01", "2026-03-10");
			apply();
			expect((await screen.findByRole("alert")).textContent).toBe(
				"couldn't load usage data (HTTP 500) - is the my-usage process still running?",
			);
		});
	});

	it("ties the explanation to both fields, and marks them only while it shows", async () => {
		const { load } = rangeLoad();
		render(
			<App loadDay={neverLoadDay} save={noSave} load={load} now={clock} />,
		);
		await screen.findByRole("region", { name: "Notional Cost" });
		open();
		for (const field of [startField(), endField()]) {
			expect(field.getAttribute("aria-invalid")).not.toBe("true");
			expect(field.getAttribute("aria-describedby")).toBeNull();
		}
		fill("2026-03-10", "2026-03-01");
		apply();
		const explanation = screen.getByRole("alert");
		expect(explanation.id).not.toBe("");
		for (const field of [startField(), endField()]) {
			expect(field.getAttribute("aria-invalid")).toBe("true");
			expect(field.getAttribute("aria-describedby")).toBe(explanation.id);
		}
		fill("2026-03-01", "2026-03-10");
		apply();
		await kpiCost("$11.00");
		for (const field of [startField(), endField()]) {
			expect(field.getAttribute("aria-invalid")).not.toBe("true");
			expect(field.getAttribute("aria-describedby")).toBeNull();
		}
	});

	it("the live region announces the range, and the CSV is named for it", async () => {
		const saved: string[] = [];
		const load = async (selection: WindowSelection) => {
			const base = payloadFor(selection, costFor(selection));
			const [day] = base.days as [DayBucket];
			return {
				...withDays(base, [
					{ ...day, day: "2026-03-01" },
					{ ...day, day: "2026-03-10" },
				]),
				breakdown: PAYLOAD.breakdown,
			};
		};
		render(
			<App
				loadDay={neverLoadDay}
				save={(filename) => saved.push(filename)}
				load={load}
				now={clock}
			/>,
		);
		await screen.findByRole("region", { name: "Notional Cost" });
		open();
		fill("2026-03-01", "2026-03-10");
		apply();
		// Two days of $11 each.
		await kpiCost("$22.00");
		expect(announced()).toBe("Usage loaded: 2026-03-01 to 2026-03-10");
		fireEvent.click(screen.getByRole("button", { name: "Download CSV" }));
		expect(saved).toEqual(["my-usage-custom-2026-03-01-to-2026-03-10.csv"]);
	});

	it("choosing a source on a range keeps the range, and asks for both", async () => {
		window.history.replaceState(
			null,
			"",
			"/?window=custom&from=2026-03-01&to=2026-03-10",
		);
		const { requested, load } = sourceLoad();
		render(
			<App loadDay={neverLoadDay} save={noSave} load={load} now={clock} />,
		);
		await kpiCost("$10.00");
		fireEvent.click(screen.getByRole("button", { name: "Claude Code" }));
		await kpiCost("$6.00");
		const range = { from: "2026-03-01", to: "2026-03-10" };
		expect(requested).toEqual([
			[range, null],
			[range, "claude"],
		]);
		expect(
			Object.fromEntries(new URLSearchParams(window.location.search)),
		).toEqual({
			window: "custom",
			from: "2026-03-01",
			to: "2026-03-10",
			source: "claude",
		});
		expect(pressed("Custom")).toBe("true");
	});

	it("choosing a range with a source picked keeps the source, and asks for both", async () => {
		window.history.replaceState(null, "", "/?source=claude");
		const { requested, load } = sourceLoad();
		render(
			<App loadDay={neverLoadDay} save={noSave} load={load} now={clock} />,
		);
		await kpiCost("$6.00");
		open();
		fill("2026-03-01", "2026-03-10");
		apply();
		await waitFor(() => expect(requested).toHaveLength(2));
		await kpiCost("$6.00");
		expect(requested).toEqual([
			["30d", "claude"],
			[{ from: "2026-03-01", to: "2026-03-10" }, "claude"],
		]);
		expect(new URLSearchParams(window.location.search).get("source")).toBe(
			"claude",
		);
		expect(pressed("Claude Code")).toBe("true");
	});
});

describe("App: the month-to-date projection (myusage-gow.31)", () => {
	// September 2026 has 30 days. Today is the 10th, so month to date holds ten days.
	const today = () => new Date(2026, 8, 10, 12);
	const projectionLine = () => screen.queryByText(/on pace for/);

	/** All sources cost $10 a day, claude alone $4 a day, codex nothing; the 30-day window is one $30 day. */
	function projectionLoad() {
		return async (window: WindowSelection, source: string | null) => {
			const base = payloadFor(window, costFor(window));
			if (window !== "mtd") return { ...base, sources: ["claude", "codex"] };
			return {
				...withDays(
					base,
					monthDays(
						2026,
						9,
						evenCosts(10, { claude: 4, codex: 0 }[source ?? ""] ?? 10),
					),
				),
				sources: ["claude", "codex"],
			};
		};
	}

	it("appears when Month to date is picked and goes when 30 days is picked", async () => {
		render(
			<App
				loadDay={neverLoadDay}
				save={noSave}
				load={projectionLoad()}
				now={today}
			/>,
		);
		await screen.findByRole("region", { name: "Notional Cost" });
		expect(projectionLine()).toBeNull();

		// Ten days at $10 are $100 so far; 100 / 10 x 30 = $300.
		fireEvent.click(screen.getByRole("button", { name: "Month to date" }));
		await waitFor(() => expect(projectionLine()).not.toBeNull());
		expect(projectionLine()?.textContent).toBe(
			"$100.00 so far (10 of 30 days, today included) - on pace for $300.00 this month, 20 days left",
		);

		fireEvent.click(screen.getByRole("button", { name: "30 days" }));
		await kpiCost("$30.00");
		expect(projectionLine()).toBeNull();
	});

	it("shows no line for Last month, a finished month with nothing left to project", async () => {
		window.history.replaceState(null, "", "/?window=last-month");
		render(
			<App
				loadDay={neverLoadDay}
				save={noSave}
				load={async (window) =>
					withDays(payloadFor(window, 0), monthDays(2026, 8, evenCosts(31, 10)))
				}
				now={today}
			/>,
		);
		await kpiCost("$310.00");
		expect(pressed("Last month")).toBe("true");
		expect(projectionLine()).toBeNull();
		expect(screen.queryByText(/so far/)).toBeNull();
	});

	it("follows the source: one source picked shows that source's figures, outside the live announcer", async () => {
		window.history.replaceState(null, "", "/?window=mtd");
		render(
			<App
				loadDay={neverLoadDay}
				save={noSave}
				load={projectionLoad()}
				now={today}
			/>,
		);
		await waitFor(() => expect(projectionLine()).not.toBeNull());
		expect(projectionLine()?.textContent).toBe(
			"$100.00 so far (10 of 30 days, today included) - on pace for $300.00 this month, 20 days left",
		);
		expect(projectionLine()?.closest("[aria-live]")).toBeNull();

		// Claude alone: ten days at $4 are $40 so far; 40 / 10 x 30 = $120.
		fireEvent.click(
			within(screen.getByRole("group", { name: "Source" })).getByRole(
				"button",
				{ name: "Claude Code" },
			),
		);
		await waitFor(() =>
			expect(projectionLine()?.textContent).toBe(
				"$40.00 so far (10 of 30 days, today included) - on pace for $120.00 this month, 20 days left",
			),
		);
		expect(projectionLine()?.closest("[aria-live]")).toBeNull();
	});

	it("shows no line for a picked source with no cost this month", async () => {
		window.history.replaceState(null, "", "/?window=mtd");
		render(
			<App
				loadDay={neverLoadDay}
				save={noSave}
				load={projectionLoad()}
				now={today}
			/>,
		);
		await waitFor(() => expect(projectionLine()).not.toBeNull());

		fireEvent.click(
			within(screen.getByRole("group", { name: "Source" })).getByRole(
				"button",
				{ name: "Codex" },
			),
		);
		await kpiCost("$0.00");
		expect(projectionLine()).toBeNull();
		expect(screen.queryByText(/so far/)).toBeNull();
	});

	it("never projects the 30-day answer while Month to date is still loading", async () => {
		let release: (p: UsagePayload) => void = () => {};
		const mtdDays = monthDays(2026, 9, evenCosts(10, 10));
		const load = (window: WindowSelection) =>
			window === "mtd"
				? new Promise<UsagePayload>((r) => {
						release = r;
					})
				: // The 30-day answer holds ten costly days of September, which would project if
					// it were read as month to date.
					Promise.resolve(withDays(payloadFor(window, 30), mtdDays));
		render(
			<App loadDay={neverLoadDay} save={noSave} load={load} now={today} />,
		);
		await screen.findByRole("region", { name: "Notional Cost" });
		expect(projectionLine()).toBeNull();

		// Record every node the click puts on the page until the loading state shows: the
		// Dashboard unmounts at once, so a projection drawn in between would be gone by the
		// time anything could look for it.
		const added: string[] = [];
		const record = (records: MutationRecord[]) => {
			for (const r of records)
				for (const n of r.addedNodes) added.push(n.textContent ?? "");
		};
		const observer = new MutationObserver(record);
		observer.observe(document.body, { childList: true, subtree: true });
		fireEvent.click(screen.getByRole("button", { name: "Month to date" }));
		expect(await screen.findByLabelText("Loading usage")).toBeTruthy();
		record(observer.takeRecords());
		observer.disconnect();
		expect(added.length).toBeGreaterThan(0);
		expect(added.join("\n")).not.toMatch(/on pace for|so far/);
		expect(projectionLine()).toBeNull();

		await act(async () =>
			release(
				withDays(payloadFor("mtd", 15), monthDays(2026, 9, evenCosts(10, 6))),
			),
		);
		await waitFor(() => expect(projectionLine()).not.toBeNull());
		expect(projectionLine()?.textContent).toBe(
			"$60.00 so far (10 of 30 days, today included) - on pace for $180.00 this month, 20 days left",
		);
	});

	it("shows no line for a custom range that starts on the 1st", async () => {
		window.history.replaceState(
			null,
			"",
			"/?window=custom&from=2026-09-01&to=2026-09-10",
		);
		render(
			<App
				loadDay={neverLoadDay}
				save={noSave}
				now={today}
				load={async (window) =>
					withDays(payloadFor(window, 0), monthDays(2026, 9, evenCosts(10, 10)))
				}
			/>,
		);
		const cost = await screen.findByRole("region", { name: "Notional Cost" });
		expect(cost.textContent).toContain("$100.00");
		expect(projectionLine()).toBeNull();
		expect(screen.queryByText(/so far/)).toBeNull();
	});
});

// The page reads only the session files that exist now (myusage-gow.72): an agent that deletes old
// ones leaves the earlier days of a window without their usage. The payload says the day each
// source's files go back to, and the page says so under the tiles when the window on show, or the
// one it is compared with, starts before it for a source with usage on show.
describe("App: how far back each source's files reach (myusage-gow.72)", () => {
	// Today is 2026-12-30. Claude Code's oldest file is from 12-14, Codex's from 09-07.
	const today = () => new Date(2026, 11, 30, 12);
	const OLDEST = { claude: "2026-12-14", codex: "2026-09-07" };
	const CLAUDE_NOTE =
		"Claude Code session files on this machine go back to 2026-12-14. Earlier days can be missing its usage, so totals and comparisons that reach past it are incomplete.";
	const BOTH_NOTE =
		"Claude Code session files on this machine go back to 2026-12-14. Codex session files on this machine go back to 2026-09-07. Earlier days can be missing their usage, so totals and comparisons that reach past them are incomplete.";
	const INCOMPLETE_MONTH =
		"The month's early days are incomplete, so there is no projection for this month.";
	const note = () => screen.queryByRole("note");
	const projectionLine = () => screen.queryByText(/on pace for/);

	/** The days a window holds, ending 2026-12-30: each source's usage on every one, $2 a day. */
	function daysOf(window: WindowSelection, source: string | null): DayBucket[] {
		const count =
			window === "mtd"
				? 30
				: (
						{ today: 1, "7d": 7, "30d": 30, "90d": 90 } as Record<
							string,
							number
						>
					)[window as string];
		const end = Date.UTC(2026, 11, 30);
		const names = source === null ? ["claude", "codex"] : [source];
		return Array.from({ length: count as number }, (_, i) => {
			const day = new Date(end - ((count as number) - 1 - i) * 86_400_000)
				.toISOString()
				.slice(0, 10);
			return {
				...(monthDays(2026, 12, [2])[0] as DayBucket),
				day,
				bySource: Object.fromEntries(
					names.map((name) => [
						name,
						{ notionalCost: 2, tokens: 10, responses: 1 },
					]),
				),
			};
		});
	}

	/** A load that answers the days of the window and source asked for, with the given oldest days. */
	const loadWith =
		(oldestDays: Record<string, string> = OLDEST) =>
		async (window: WindowSelection, source: string | null) => ({
			...withDays(payloadFor(window, 0), daysOf(window, source)),
			sources: ["claude", "codex"],
			oldestDays,
		});

	async function renderAt(search: string, load = loadWith()): Promise<void> {
		window.history.replaceState(null, "", search);
		render(
			<App loadDay={neverLoadDay} save={noSave} load={load} now={today} />,
		);
		await screen.findByRole("region", { name: "Notional Cost" });
	}

	it("names Claude Code and the day on 30 days with all sources: its previous 30 days start before 12-14, Codex's files reach back further", async () => {
		await renderAt("/?window=30d");
		expect(note()?.textContent).toBe(CLAUDE_NOTE);
	});

	it("shows no note on 30 days with the source filter on Codex", async () => {
		await renderAt("/?window=30d&source=codex");
		await screen.findByRole("region", { name: "Notional Cost" });
		expect(note()).toBeNull();
	});

	it("names Claude Code alone with the source filter on Claude Code", async () => {
		await renderAt("/?window=30d&source=claude");
		expect(note()?.textContent).toBe(CLAUDE_NOTE);
	});

	it("names both sources on 90 days", async () => {
		await renderAt("/?window=90d");
		expect(note()?.textContent).toBe(BOTH_NOTE);
	});

	it("shows no note on 7 days: the previous 7 days start on 2026-12-17, inside both", async () => {
		await renderAt("/?window=7d");
		expect(note()).toBeNull();
	});

	it("shows no note when every oldest day is on or before the previous window's first day, and one on the day after", async () => {
		// The previous 7 days start on 12-17: a source that goes back to exactly then loses nothing.
		await renderAt("/?window=7d", loadWith({ claude: "2026-12-17" }));
		expect(note()).toBeNull();
		cleanup();
		await renderAt("/?window=7d", loadWith({ claude: "2026-12-18" }));
		expect(note()?.textContent).toBe(CLAUDE_NOTE.replace("12-14", "12-18"));
	});

	it("says nothing about a source the payload has no oldest day for", async () => {
		await renderAt("/?window=90d", loadWith({ codex: "2026-09-07" }));
		expect(note()?.textContent).toBe(
			"Codex session files on this machine go back to 2026-09-07. Earlier days can be missing its usage, so totals and comparisons that reach past it are incomplete.",
		);
	});

	it("follows the window and the source as they are picked", async () => {
		await renderAt("/?window=7d");
		expect(note()).toBeNull();

		fireEvent.click(screen.getByRole("button", { name: "90 days" }));
		await waitFor(() => expect(note()?.textContent).toBe(BOTH_NOTE));

		fireEvent.click(
			within(screen.getByRole("group", { name: "Source" })).getByRole(
				"button",
				{ name: "Codex" },
			),
		);
		await waitFor(() =>
			expect(note()?.textContent).toBe(
				"Codex session files on this machine go back to 2026-09-07. Earlier days can be missing its usage, so totals and comparisons that reach past it are incomplete.",
			),
		);
	});

	it("is plain text under the tiles: role note, not a live region, not a tile, and no axe violation", async () => {
		await renderAt("/?window=30d");
		const text = note() as HTMLElement;
		expect(text.closest("[aria-live]")).toBeNull();
		expect(text.closest("[role=status], [role=alert], [role=log]")).toBeNull();
		const lastTile = screen.getByRole("region", { name: "Total Tokens" });
		expect(
			lastTile.compareDocumentPosition(text) & Node.DOCUMENT_POSITION_FOLLOWING,
		).toBeTruthy();
		expect(lastTile.contains(text)).toBe(false);
		expect(announcedText()).not.toContain("go back to");
		await expectNoAxeViolations(text.closest("div") as HTMLElement);
	});

	describe("Month to date", () => {
		it("replaces the projection with a sentence when the month's first day is before the oldest day", async () => {
			// December 1 is before 12-14: the first two weeks of the month are missing usage.
			await renderAt("/?window=mtd");
			expect(projectionLine()).toBeNull();
			expect(screen.getByText(INCOMPLETE_MONTH)).toBeTruthy();
			expect(screen.queryByText(/so far/)).toBeNull();
			expect(note()?.textContent).toBe(CLAUDE_NOTE);
			expect(
				screen.getByText(INCOMPLETE_MONTH).closest("[aria-live]"),
			).toBeNull();
		});

		it("keeps the projection as it is when the month's first day is on or after every oldest day", async () => {
			await renderAt(
				"/?window=mtd",
				// The 30 days before December 1 start on November 1: nothing is cut off anywhere.
				loadWith({ claude: "2026-11-01", codex: "2026-10-01" }),
			);
			// Thirty days at $2 are $60 so far; 60 / 30 x 31 = $62.
			expect(projectionLine()?.textContent).toBe(
				"$60.00 so far (30 of 31 days, today included) - on pace for $62.00 this month, 1 day left",
			);
			expect(screen.queryByText(INCOMPLETE_MONTH)).toBeNull();
			expect(note()).toBeNull();
		});

		it("follows the source: the sentence goes when the source picked starts early enough", async () => {
			await renderAt(
				"/?window=mtd",
				loadWith({ claude: "2026-12-14", codex: "2026-12-01" }),
			);
			expect(screen.getByText(INCOMPLETE_MONTH)).toBeTruthy();
			fireEvent.click(
				within(screen.getByRole("group", { name: "Source" })).getByRole(
					"button",
					{ name: "Codex" },
				),
			);
			await waitFor(() => expect(projectionLine()).not.toBeNull());
			expect(screen.queryByText(INCOMPLETE_MONTH)).toBeNull();
		});

		it("says nothing in a window that is not Month to date", async () => {
			await renderAt("/?window=30d");
			expect(screen.queryByText(INCOMPLETE_MONTH)).toBeNull();
		});
	});
});

// Days are counted in the zone of the my-usage process, and times are drawn in the browser's.
// When the two are at different offsets a line under the title says so (myusage-gow.92). The
// browser's zone here is the test process's own, pinned through TZ.
describe("App: the time zone the days are counted in (myusage-gow.92)", () => {
	beforeEach(() => {
		vi.stubEnv("TZ", "Asia/Tokyo");
	});
	afterEach(() => {
		vi.unstubAllEnvs();
	});

	const BERLIN_NOTE =
		"Days are counted in Europe/Berlin time; times show in the browser's zone, Asia/Tokyo.";
	const inZone = (timeZone: string) => async () => ({ ...PAYLOAD, timeZone });

	it("says which zone the days follow and which the times show in, when the offsets differ", async () => {
		render(
			<App
				loadDay={neverLoadDay}
				save={noSave}
				load={inZone("Europe/Berlin")}
			/>,
		);
		expect(await screen.findByText(BERLIN_NOTE)).toBeTruthy();
	});

	it("sits under the title, as plain text rather than an alert or a status", async () => {
		render(
			<App
				loadDay={neverLoadDay}
				save={noSave}
				load={inZone("Europe/Berlin")}
			/>,
		);
		const note = await screen.findByText(BERLIN_NOTE);
		expect(note.tagName).toBe("P");
		const title = screen.getByRole("heading", { name: "my-usage" });
		expect(
			title.compareDocumentPosition(note) & Node.DOCUMENT_POSITION_FOLLOWING,
		).toBeTruthy();
		expect(title.parentElement?.contains(note)).toBe(true);
		expect(note.getAttribute("role")).toBeNull();
		expect(screen.queryByRole("alert")).toBeNull();
	});

	it("says nothing when the page's zone is at the same offset as the days' (Tokyo and Seoul)", async () => {
		render(
			<App loadDay={neverLoadDay} save={noSave} load={inZone("Asia/Seoul")} />,
		);
		await screen.findByRole("region", { name: "Notional Cost" });
		expect(screen.queryByText(/Days are counted in/)).toBeNull();
	});

	it("compares the offsets at the page's clock: London and a zone on UTC agree in winter, not in summer time", async () => {
		vi.stubEnv("TZ", "Africa/Abidjan");
		const london = inZone("Europe/London");
		render(
			<App
				loadDay={neverLoadDay}
				save={noSave}
				load={london}
				now={() => new Date(Date.UTC(2026, 0, 15, 12))}
			/>,
		);
		await screen.findByRole("region", { name: "Notional Cost" });
		expect(screen.queryByText(/Days are counted in/)).toBeNull();
		cleanup();
		render(
			<App
				loadDay={neverLoadDay}
				save={noSave}
				load={london}
				now={() => new Date(Date.UTC(2026, 6, 15, 12))}
			/>,
		);
		expect(
			await screen.findByText(
				"Days are counted in Europe/London time; times show in the browser's zone, Africa/Abidjan.",
			),
		).toBeTruthy();
	});

	it("is absent while the first answer loads, and shows once it arrives", async () => {
		let resolve: (payload: UsagePayload) => void = () => {};
		const pending = new Promise<UsagePayload>((r) => {
			resolve = r;
		});
		render(<App loadDay={neverLoadDay} save={noSave} load={() => pending} />);
		expect(screen.getByLabelText("Loading usage")).toBeTruthy();
		expect(screen.queryByText(/Days are counted in/)).toBeNull();
		resolve({ ...PAYLOAD, timeZone: "Europe/Berlin" });
		expect(await screen.findByText(BERLIN_NOTE)).toBeTruthy();
	});

	it("is absent while another window loads, and when a load fails", async () => {
		let reject: (reason: Error) => void = () => {};
		const failing = new Promise<UsagePayload>((_, r) => {
			reject = r;
		});
		const load = (window: WindowSelection) =>
			window === "7d"
				? failing
				: Promise.resolve({ ...PAYLOAD, timeZone: "Europe/Berlin" });
		render(<App loadDay={neverLoadDay} save={noSave} load={load} />);
		await screen.findByText(BERLIN_NOTE);
		fireEvent.click(screen.getByRole("button", { name: "7 days" }));
		await screen.findByLabelText("Loading usage");
		expect(screen.queryByText(/Days are counted in/)).toBeNull();
		reject(new Error("couldn't load (HTTP 500)"));
		await screen.findByRole("alert");
		expect(screen.queryByText(/Days are counted in/)).toBeNull();
	});

	it("keeps the page's normal content and says nothing for a server zone this browser cannot resolve", async () => {
		render(
			<App loadDay={neverLoadDay} save={noSave} load={inZone("Foo/Bar")} />,
		);
		expect(
			await screen.findByRole("region", { name: "Notional Cost" }),
		).toBeTruthy();
		expect(screen.getByRole("heading", { name: "my-usage" })).toBeTruthy();
		expect(screen.queryByText(/Days are counted in/)).toBeNull();
		expect(screen.queryByRole("alert")).toBeNull();
	});

	it("renders normally and says nothing when the browser cannot name its own zone (Intl reports none)", async () => {
		// With a TZ that Intl cannot name, resolvedOptions().timeZone is undefined.
		vi.stubEnv("TZ", "Foo/Bar");
		expect(Intl.DateTimeFormat().resolvedOptions().timeZone).toBeUndefined();
		render(
			<App
				loadDay={neverLoadDay}
				save={noSave}
				load={inZone("Europe/Berlin")}
			/>,
		);
		expect(
			await screen.findByRole("region", { name: "Notional Cost" }),
		).toBeTruthy();
		expect(screen.getByRole("heading", { name: "my-usage" })).toBeTruthy();
		expect(screen.queryByText(/Days are counted in/)).toBeNull();
		expect(screen.queryByText(/undefined/)).toBeNull();
		expect(screen.queryByRole("alert")).toBeNull();
	});

	it("says nothing when the server could not name its zone (null)", async () => {
		render(
			<App
				loadDay={neverLoadDay}
				save={noSave}
				load={async () => ({ ...PAYLOAD, timeZone: null })}
			/>,
		);
		await screen.findByRole("region", { name: "Notional Cost" });
		expect(screen.queryByText(/Days are counted in/)).toBeNull();
		expect(screen.queryByRole("alert")).toBeNull();
	});

	it("says nothing, and still renders, for an older server whose answer has no zone at all", async () => {
		const { timeZone: _omitted, ...older } = PAYLOAD;
		render(
			<App
				loadDay={neverLoadDay}
				save={noSave}
				load={async () => older as unknown as UsagePayload}
			/>,
		);
		await screen.findByRole("region", { name: "Notional Cost" });
		expect(screen.queryByText(/Days are counted in/)).toBeNull();
		expect(screen.queryByRole("alert")).toBeNull();
	});

	it("is absent on a first load that fails", async () => {
		render(
			<App
				loadDay={neverLoadDay}
				save={noSave}
				load={async () => {
					throw new Error("couldn't load (HTTP 500)");
				}}
			/>,
		);
		await screen.findByRole("alert");
		expect(screen.queryByText(/Days are counted in/)).toBeNull();
	});
});

/** The text of the page's live region: what assistive tech is told when the page reloads. */
function announcedText(): string {
	return document.querySelector("[aria-live]")?.textContent ?? "";
}
