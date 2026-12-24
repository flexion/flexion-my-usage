// @vitest-environment jsdom
// The page's performance budget (myusage-gow.29): a year of heavy usage - 2,000 responses a day
// for 365 days, three sources, fifteen models - must reach an interactive page in under two
// seconds on CI hardware. "First render" is measured the way a reader meets it: the payload comes
// through the real loader (a 2.5 MB JSON body parsed by `Response.json()`), the page mounts, and
// the clock stops once every section is on screen and a control answers a click. The server's
// half of the budget is src/performance.test.ts.
import {
	cleanup,
	fireEvent,
	render,
	screen,
	within,
} from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { App } from "./App";
import { loadUsage } from "./api";
import { heavyYearPayload } from "./heavy-year.fixtures";

/** The page, from mount to interactive, on a year of heavy usage. */
const PAGE_BUDGET_MS = 2_000;

// Building the payload and its JSON is the slow part of setup, not of what is measured.
vi.setConfig({ testTimeout: 60_000 });

beforeEach(() => {
	window.history.replaceState(
		null,
		"",
		"/?window=custom&from=2025-06-16&to=2026-06-15",
	);
});
afterEach(cleanup);

describe("first render of a year of heavy usage", () => {
	it(`is interactive within ${PAGE_BUDGET_MS} ms`, async () => {
		const body = JSON.stringify(heavyYearPayload());
		const load = (
			window: Parameters<typeof loadUsage>[1],
			source: string | null,
		) => loadUsage(async () => new Response(body), window, source);

		const started = performance.now();
		render(
			<App load={load} save={() => {}} now={() => new Date(2026, 5, 15, 13)} />,
		);
		const daily = await screen.findByRole("region", { name: "Daily Cost" });
		// Interactive: a control answers. Switching the chart to tokens redraws its biggest section.
		fireEvent.click(within(daily).getByRole("button", { name: "Tokens" }));
		const elapsed = performance.now() - started;

		// The whole year is on the page, not a truncated draw that happens to be quick.
		expect(
			within(
				await screen.findByRole("region", { name: "Daily Tokens" }),
			).getByRole("img", { name: /365 days from 2025-06-16 to 2026-06-15/ }),
		).toBeTruthy();
		expect(screen.getAllByRole("region").length).toBeGreaterThan(10);
		expect(elapsed).toBeLessThan(PAGE_BUDGET_MS);
	});
});
