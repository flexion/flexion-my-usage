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
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import type { UsagePayload } from "../usage-payload";
import { App } from "./App";
import { expectNoAxeViolations, FULL_PAYLOAD } from "./a11y.fixtures.js";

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
	latency: { sources: [], byModel: [] },
	projects: [],
	sessions: [],
	breakdown: [],
	skipped: { skipped: 0, total: 1 },
	planMonthlyPrice: null,
};

async function renderApp(payload: UsagePayload = FULL_PAYLOAD) {
	const view = render(<App save={() => {}} load={async () => payload} />);
	await screen.findByRole("region", { name: "Notional Cost" });
	return view;
}

const clean = (view: { container: HTMLElement }) =>
	expectNoAxeViolations(view.container, { wholePage: true });

const press = (name: string, scope: HTMLElement = document.body) =>
	fireEvent.click(within(scope).getByRole("button", { name }));

const section = (name: string) => screen.getByRole("region", { name });

describe("accessibility (axe)", () => {
	it("fails on a real violation, so a clean run means something", async () => {
		const bad = render(<button type="button" />);
		await expect(expectNoAxeViolations(bad.container)).rejects.toHaveProperty(
			"actual",
			[expect.stringContaining("button-name")],
		);
	});

	it("the loading page", async () => {
		const view = render(
			<App save={() => {}} load={() => new Promise<UsagePayload>(() => {})} />,
		);
		await clean(view);
	});

	it("the error page", async () => {
		const view = render(
			<App save={() => {}} load={() => Promise.reject(new Error("down"))} />,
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

	/** The table a chart's "data table" disclosure holds, as rows of cell text. */
	const tableOf = (scope: HTMLElement, name: string) => {
		const summary = within(scope).getByText(name);
		const details = summary.closest("details") as HTMLElement;
		expect(summary.tagName).toBe("SUMMARY");
		return [...details.querySelectorAll("tr")].map((row) =>
			[...row.querySelectorAll("th, td")].map((cell) => cell.textContent),
		);
	};

	it("the daily chart says what it shows, and its table has every day", async () => {
		await renderApp();
		const daily = section("Daily Cost");
		expect(chartImage(daily).getAttribute("aria-label")).toBe(
			"Daily Cost by model, 3 days from 2026-09-01 to 2026-09-03. Total $7.75, highest day 2026-09-03 at $4.00. The data table below has every figure.",
		);
		const rows = tableOf(daily, "Daily Cost data table");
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
		expect(tableOf(daily, "Daily Cost data table")[0]).toEqual([
			"Day",
			"Total",
		]);
		press("By source", daily);
		expect(chartImage(daily).getAttribute("aria-label")).toMatch(
			/^Daily Cost by source, 3 days/,
		);
		expect(tableOf(daily, "Daily Cost data table")[0]).toEqual([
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
		expect(tableOf(daily, "Daily Tokens data table")[0]).toEqual([
			"Day",
			"Input",
			"Total",
		]);
	});

	it("the distribution histogram says what it shows, and its table has every bin", async () => {
		await renderApp();
		const distribution = section("Cost distribution by day");
		expect(chartImage(distribution).getAttribute("aria-label")).toBe(
			"Cost distribution by day: a histogram of 2 days with a cost, median $3.88, p90 $3.98, heaviest day 2026-09-03 at $4.00. The data table below has every bin.",
		);
		const rows = tableOf(distribution, "Cost distribution by day data table");
		expect(rows[0]).toEqual(["Cost range", "Days"]);
		expect(rows.slice(1).map((row) => row[1])).toEqual(["0", "2"]);
	});

	it("no chart is a keyboard stop of its own, in any mode", async () => {
		const view = await renderApp();
		const daily = section("Daily Cost");
		const stops = () =>
			view.container.querySelectorAll("svg[tabindex], svg[role='application']");
		expect(stops().length).toBe(0);
		press("By source", daily);
		press("Pie", daily);
		expect(stops().length).toBe(0);
		press("By model", daily);
		expect(stops().length).toBe(0);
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
	it("one polite region announces loading and what loaded; nothing else on the page is live", async () => {
		let resolve: (payload: UsagePayload) => void = () => {};
		const pending = new Promise<UsagePayload>((r) => {
			resolve = r;
		});
		const { container } = render(<App save={() => {}} load={() => pending} />);
		const live = () => container.querySelectorAll("[aria-live]");
		expect(live().length).toBe(1);
		expect(live()[0]?.getAttribute("aria-live")).toBe("polite");
		expect(live()[0]?.textContent).toBe("Loading usage");
		resolve({ ...FULL_PAYLOAD, skipped: { skipped: 0, total: 1 } });
		await screen.findByRole("region", { name: "Notional Cost" });
		expect(live().length).toBe(1);
		expect(live()[0]?.textContent).toBe("Usage loaded: Last 30 days");
		expect(
			container.querySelectorAll("[role='status'], [role='alert']").length,
		).toBe(0);
	});

	it("says nothing of its own when loading fails: the error is its own alert", async () => {
		const { container } = render(
			<App save={() => {}} load={() => Promise.reject(new Error("down"))} />,
		);
		await screen.findByRole("alert");
		expect(container.querySelector("[aria-live]")?.textContent).toBe("");
	});

	it("announces the new window when the window changes", async () => {
		const { container } = await renderApp();
		press("7 days");
		await waitFor(() =>
			expect(container.querySelector("[aria-live]")?.textContent).toBe(
				"Usage loaded: Last 7 days",
			),
		);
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
				name: "2026-09-01 09:05, show session details",
			}),
		).toBeTruthy();
	});
});
