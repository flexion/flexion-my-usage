// @vitest-environment jsdom
// Accessibility checks (myusage-gow.26): axe-core over every section in the states a reader can
// put it in - each toggle, each drawer, each empty state. axe runs against the real rendered DOM,
// recharts included. Text contrast is the one thing jsdom can't compute, see lib/contrast.test.ts.
import {
	cleanup,
	fireEvent,
	render,
	screen,
	waitFor,
	within,
} from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { UsagePayload } from "../usage-payload";
import { App, announcement } from "./App";
import { expectNoAxeViolations, FULL_PAYLOAD } from "./a11y.fixtures.js";
import { cacheLatency } from "./lib/latency.fixtures.js";
import { neverLoadDay } from "./loadDay.fixtures.js";

// Each case renders the whole page and runs axe over every node of it; under a parallel coverage
// run that came within a second of the default 5s.
vi.setConfig({ testTimeout: 20_000 });

beforeEach(() => {
	window.history.replaceState(null, "", "/");
});
afterEach(cleanup);
afterEach(() => {
	document.body.style.paddingRight = "";
});

const EMPTY: UsagePayload = {
	...FULL_PAYLOAD,
	days: FULL_PAYLOAD.days.map((d) => ({
		...d,
		byModel: {},
		bySource: {},
		notionalCost: 0,
		tokens: 0,
		responses: 0,
	})),
	efficiency: {
		...FULL_PAYLOAD.efficiency,
		responses: 0,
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
	skipped: { skipped: 0, total: 1 },
	reading: { newest: {}, skipped: 0, total: 1 },
	planMonthlyPrice: null,
};

async function renderApp(payload: UsagePayload = FULL_PAYLOAD) {
	const view = render(
		<App loadDay={neverLoadDay} save={() => {}} load={async () => payload} />,
	);
	await screen.findByRole("region", { name: "Notional Cost" });
	return view;
}

const clean = (view: { container: HTMLElement }) =>
	expectNoAxeViolations(view.container);

const press = (name: string, scope: HTMLElement = document.body) =>
	fireEvent.click(within(scope).getByRole("button", { name }));

const section = (name: string) => screen.getByRole("region", { name });

describe("accessibility (axe)", () => {
	it("fails on a real violation, so a clean run means something", async () => {
		const bad = render(<button type="button" />);
		await expect(clean(bad)).rejects.toHaveProperty(
			"actual",
			expect.arrayContaining([expect.stringContaining("button-name")]),
		);
	});

	it("checks for a focusable element inside aria-hidden content (the rule jsdom can't run unaided)", async () => {
		const bad = render(
			<main>
				<div aria-hidden="true">
					<button type="button">hidden but focusable</button>
				</div>
			</main>,
		);
		await expect(clean(bad)).rejects.toHaveProperty(
			"actual",
			expect.arrayContaining([expect.stringContaining("aria-hidden-focus")]),
		);
	});

	it("fails, rather than passes, when a rule errors out instead of giving a verdict", async () => {
		const real = document.elementFromPoint;
		document.elementFromPoint = () => {
			throw new Error("no layout here");
		};
		try {
			const view = render(
				<main>
					<div aria-hidden="true">
						<button type="button">x</button>
					</div>
				</main>,
			);
			await expect(clean(view)).rejects.toHaveProperty(
				"actual",
				expect.arrayContaining([
					expect.stringContaining("aria-hidden-focus: did not run"),
				]),
			);
		} finally {
			document.elementFromPoint = real;
		}
	});

	it("the loading page", async () => {
		const view = render(
			<App
				loadDay={neverLoadDay}
				save={() => {}}
				load={() => new Promise<UsagePayload>(() => {})}
			/>,
		);
		await clean(view);
	});

	it("the error page", async () => {
		const view = render(
			<App
				loadDay={neverLoadDay}
				save={() => {}}
				load={() => Promise.reject(new Error("down"))}
			/>,
		);
		await screen.findByRole("alert");
		await clean(view);
	});

	it("every section, populated", async () => {
		await clean(await renderApp());
	});

	it("every section, empty", async () => {
		await clean(await renderApp(EMPTY));
	});

	it.each(["Total", "By source", "By model"])(
		"the daily chart stacked %s, in each measure",
		async (stack) => {
			const view = await renderApp();
			const daily = section("Daily Cost");
			press(stack, daily);
			for (const measure of ["Tokens", "Cost"]) {
				press(measure, daily);
				await clean(view);
			}
		},
	);

	it.each(["By model", "By source"])(
		"the daily pie, stacked %s",
		async (stack) => {
			const view = await renderApp();
			const daily = section("Daily Cost");
			press(stack, daily);
			press("Pie", daily);
			await clean(view);
		},
	);

	it("the distribution histogram in each measure", async () => {
		const view = await renderApp();
		press("Tokens", section("Cost distribution by day"));
		await clean(view);
	});

	it("the model table ranked by each measure, with a family open", async () => {
		const view = await renderApp();
		const models = section("By model");
		press("Claude Opus", models);
		// The cost bars are on the page being checked: one for the family, one for each version.
		expect(
			models.querySelectorAll('[role="img"][aria-label^="Cost by token type"]'),
		).toHaveLength(3);
		for (const measure of ["Tokens", "Responses", "Cost"]) {
			press(measure, models);
			await clean(view);
		}
	});

	it("the window and source pickers", async () => {
		const view = await renderApp();
		press("7 days");
		await waitFor(() => screen.getByRole("region", { name: "Notional Cost" }));
		press("opencode");
		await waitFor(() => screen.getByRole("region", { name: "Notional Cost" }));
		await clean(view);
	});

	it("the custom date range form, without and with an explanation", async () => {
		const view = await renderApp();
		press("Custom");
		await clean(view);
		fireEvent.change(screen.getByLabelText("Start date"), {
			target: { value: "2026-03-10" },
		});
		fireEvent.change(screen.getByLabelText("End date"), {
			target: { value: "2026-03-01" },
		});
		press("Apply");
		await screen.findByRole("alert");
		await clean(view);
	});

	it("the day drawer", async () => {
		const view = await renderApp();
		fireEvent.change(screen.getByLabelText("Jump to day"), {
			target: { value: "2026-09-01" },
		});
		await screen.findByRole("dialog", { name: "Usage on 2026-09-01" });
		await clean(view);
	});

	it("the session drawer", async () => {
		const view = await renderApp();
		const sessions = section("Sessions");
		const open = sessions.querySelector("button[aria-haspopup='dialog']");
		fireEvent.click(open as Element);
		await screen.findByRole("dialog", { name: "Session ses_main" });
		await clean(view);
	});
});

describe("text alternatives for the charts", () => {
	const chartImage = (scope: HTMLElement) =>
		within(scope).getByRole("img", { name: /^(Daily|Cost distribution)/ });

	/**
	 * The table a chart's "data table" disclosure holds, as rows of cell text. The table is built
	 * when the disclosure opens (myusage-gow.29), so this opens it the way a reader does.
	 */
	const tableOf = async (scope: HTMLElement, name: string) => {
		const summary = within(scope).getByText(name);
		const details = summary.closest("details") as HTMLDetailsElement;
		expect(summary.tagName).toBe("SUMMARY");
		if (!details.open) fireEvent.click(summary);
		await waitFor(() => expect(details.querySelector("table")).not.toBeNull());
		return [...details.querySelectorAll("tr")].map((row) =>
			[...row.querySelectorAll("th, td")].map((cell) => cell.textContent),
		);
	};

	it("the daily chart says what it shows, and its table has every day", async () => {
		await renderApp();
		const daily = section("Daily Cost");
		expect(chartImage(daily).getAttribute("aria-label")).toBe(
			"Daily Cost by model, 3 days from 2026-09-01 to 2026-09-03. Total $7.75, highest day 2026-09-03 at $4.00. This period avg $2.58/day. Prev period avg $1.67/day. The data table below has every figure.",
		);
		const rows = await tableOf(daily, "Daily Cost data table");
		expect(rows[0]).toEqual([
			"Day",
			"claude-opus-4-5",
			"claude-opus-4-1",
			"Total",
		]);
		expect(rows.slice(1)).toEqual([
			["2026-09-01", "$2.50", "$1.25", "$3.75"],
			["2026-09-02", "$0.00", "$0.00", "$0.00"],
			["2026-09-03", "$4.00", "$0.00", "$4.00"],
		]);
	});

	it("the daily chart's label and table follow the stack and the measure", async () => {
		await renderApp();
		const daily = section("Daily Cost");
		press("Total", daily);
		expect(chartImage(daily).getAttribute("aria-label")).toMatch(
			/^Daily Cost, 3 days/,
		);
		expect((await tableOf(daily, "Daily Cost data table"))[0]).toEqual([
			"Day",
			"Total",
		]);
		press("By source", daily);
		expect(chartImage(daily).getAttribute("aria-label")).toMatch(
			/^Daily Cost by source, 3 days/,
		);
		expect((await tableOf(daily, "Daily Cost data table"))[0]).toEqual([
			"Day",
			"opencode",
			"Claude Code",
			"Total",
		]);
		press("Tokens", daily);
		expect(chartImage(daily).getAttribute("aria-label")).toMatch(
			/^Daily Tokens by source, 3 days from 2026-09-01 to 2026-09-03\. Total 3\.1k, highest day 2026-09-01 at 1\.6k/,
		);
	});

	it("the daily chart's table splits Tokens into their buckets under Total", async () => {
		await renderApp();
		const daily = section("Daily Cost");
		press("Total", daily);
		press("Tokens", daily);
		expect((await tableOf(daily, "Daily Tokens data table"))[0]).toEqual([
			"Day",
			"Input",
			"Total",
		]);
		expect(chartImage(daily).getAttribute("aria-label")).toMatch(
			/^Daily Tokens by token type, 3 days/,
		);
	});

	it("the distribution histogram says what it shows, and its table has every bin", async () => {
		await renderApp();
		const distribution = section("Cost distribution by day");
		expect(chartImage(distribution).getAttribute("aria-label")).toBe(
			"Cost distribution by day: a histogram of 2 days with a cost, median $3.88, mean $3.88, p90 $3.98, heaviest day 2026-09-03 at $4.00. The data table below has every bin.",
		);
		const rows = await tableOf(
			distribution,
			"Cost distribution by day data table",
		);
		expect(rows[0]).toEqual(["Cost range", "Days"]);
		expect(rows.slice(1).map((row) => row[1])).toEqual(["0", "2"]);
	});

	it("the distribution histogram in Tokens says so, and its table's rows are headed by their range", async () => {
		await renderApp();
		press("Tokens", section("Cost distribution by day"));
		const distribution = section("Tokens distribution by day");
		expect(
			within(distribution)
				.getByRole("img", { name: /^Tokens distribution/ })
				.getAttribute("aria-label"),
		).toMatch(
			/^Tokens distribution by day: a histogram of 2 days with usage, median /,
		);
		const rows = await tableOf(
			distribution,
			"Tokens distribution by day data table",
		);
		expect(rows[0]).toEqual(["Token range", "Days"]);
		const details = within(distribution)
			.getByText("Tokens distribution by day data table")
			.closest("details") as HTMLElement;
		const heads = within(details).getAllByRole("rowheader");
		expect(heads.length).toBe(rows.length - 1);
		expect(heads.map((head) => head.textContent)).toEqual(
			rows.slice(1).map((row) => row[0]),
		);
	});

	it("no chart is a keyboard stop of its own, in any stack, measure or shape", async () => {
		const view = await renderApp();
		const daily = section("Daily Cost");
		// What a keyboard reaches: natively focusable elements and anything with a tabindex, minus
		// those taken out of the tab order (tabindex -1) or disabled.
		const stopsIn = (region: Element) =>
			[
				...region.querySelectorAll(
					"a[href], button, input, select, textarea, [tabindex], [contenteditable]",
				),
			].filter(
				(el) =>
					!el.hasAttribute("disabled") &&
					Number(el.getAttribute("tabindex") ?? 0) >= 0,
			);
		// A chart is a drawing standing in for a table: an image to assistive tech, or hidden from
		// it. Neither may hold a tab stop.
		const drawings = () =>
			view.container.querySelectorAll("[role='img'], [aria-hidden='true']");
		let inspected = 0;
		for (const stack of ["Total", "By source", "By model"]) {
			press(stack, daily);
			for (const shape of stack === "Total" ? [null] : ["Bars", "Pie"]) {
				if (shape) press(shape, daily);
				for (const measure of ["Tokens", "Cost"]) {
					press(measure, daily);
					const found = [...drawings()];
					// The daily chart (an image) or the pie (hidden), and the distribution histogram.
					expect(found.length).toBeGreaterThanOrEqual(2);
					for (const drawing of found) {
						expect(stopsIn(drawing).map((el) => el.outerHTML)).toEqual([]);
						inspected++;
					}
					expect(view.container.querySelector("svg[role='application']")).toBe(
						null,
					);
				}
			}
		}
		// 3 stacks: Total once, the other two in bars and pie; each in two measures.
		expect(inspected).toBeGreaterThanOrEqual(5 * 2 * 2);
	});

	it("the pie is hidden from assistive tech; the share list beside it says the same", async () => {
		const view = await renderApp();
		const daily = section("Daily Cost");
		press("Pie", daily);
		const pie = view.container.querySelector(".recharts-pie");
		expect(pie?.closest("[aria-hidden='true']")).not.toBeNull();
		expect(
			within(daily).getByRole("list", { name: "Share of cost by model" }),
		).toBeTruthy();
	});
});

describe("live regions", () => {
	/** Everything on the page a screen reader may announce unprompted. */
	const liveRegions = (container: HTMLElement) => [
		...container.querySelectorAll(
			"[aria-live], [role='status'], [role='alert']",
		),
	];
	const announcer = (container: HTMLElement) =>
		container.querySelector("[aria-live]") as HTMLElement;

	it("one polite region announces loading and what loaded; the skipped-usage-files note is the only other live element", async () => {
		let resolve: (payload: UsagePayload) => void = () => {};
		const pending = new Promise<UsagePayload>((r) => {
			resolve = r;
		});
		const { container } = render(
			<App loadDay={neverLoadDay} save={() => {}} load={() => pending} />,
		);
		expect(liveRegions(container)).toEqual([announcer(container)]);
		expect(announcer(container).getAttribute("aria-live")).toBe("polite");
		expect(announcer(container).textContent).toBe("Loading usage");
		// The fixture's own data: one of three usage files could not be read.
		resolve(FULL_PAYLOAD);
		await screen.findByRole("region", { name: "Notional Cost" });
		const note = screen.getByRole("status");
		expect(note.textContent).toContain("1 of 3 usage files could not be read");
		expect(liveRegions(container)).toEqual([announcer(container), note]);
		expect(announcer(container).textContent).toBe(
			"Usage loaded: Last 30 days, all sources",
		);
	});

	it("says nothing of its own when loading fails: the error is its own alert", async () => {
		const { container } = render(
			<App
				loadDay={neverLoadDay}
				save={() => {}}
				load={() => Promise.reject(new Error("down"))}
			/>,
		);
		const alert = await screen.findByRole("alert");
		expect(announcer(container).textContent).toBe("");
		expect(liveRegions(container)).toEqual([announcer(container), alert]);
	});

	it("announces the new window when the window changes", async () => {
		const { container } = await renderApp();
		press("7 days");
		await waitFor(() =>
			expect(announcer(container).textContent).toBe(
				"Usage loaded: Last 7 days, all sources",
			),
		);
	});

	it("announces the source when the source changes, and all sources when it is cleared", async () => {
		const { container } = await renderApp();
		press("opencode");
		await waitFor(() =>
			expect(announcer(container).textContent).toBe(
				"Usage loaded: Last 30 days, opencode only",
			),
		);
		press("All");
		await waitFor(() =>
			expect(announcer(container).textContent).toBe(
				"Usage loaded: Last 30 days, all sources",
			),
		);
	});

	it("names no source when there is only one to choose from", async () => {
		const { container } = await renderApp({
			...FULL_PAYLOAD,
			sources: ["claude"],
		});
		expect(announcer(container).textContent).toBe("Usage loaded: Last 30 days");
	});

	it("describes the window the payload answers, not the one picked since", () => {
		const ready = {
			status: "ready",
			payload: FULL_PAYLOAD,
			window: "30d",
			source: null,
		} as const;
		// Picking 7 days re-renders once with the old payload before the load starts; the text
		// comes from the state, which still says 30 days.
		expect(announcement(ready)).toBe("Usage loaded: Last 30 days, all sources");
		expect(announcement({ ...ready, window: "7d", source: "claude" })).toBe(
			"Usage loaded: Last 7 days, Claude Code only",
		);
		expect(
			announcement({
				...ready,
				window: { from: "2026-03-01", to: "2026-03-10" },
			}),
		).toBe("Usage loaded: 2026-03-01 to 2026-03-10, all sources");
	});
});

describe("keyboard", () => {
	it("nothing on the page takes a positive tabindex, so tab order is document order", async () => {
		const view = await renderApp();
		fireEvent.click(
			section("Sessions").querySelector(
				"button[aria-haspopup='dialog']",
			) as Element,
		);
		await screen.findByRole("dialog");
		expect(
			view.container.querySelectorAll(
				"[tabindex]:not([tabindex='-1']):not([tabindex='0'])",
			).length,
		).toBe(0);
	});

	it("each session's open button says what it opens, starting with its visible text", async () => {
		await renderApp();
		expect(
			screen.getByRole("button", {
				name: "2026-09-01 09:05, Claude Code, code/app, show session details",
			}),
		).toBeTruthy();
	});
});
