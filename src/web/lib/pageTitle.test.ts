import { describe, expect, it } from "vitest";
import { PAGE_TITLE, pageTitle } from "./pageTitle";

describe("pageTitle", () => {
	it("is the page's name when nothing is on show", () => {
		expect(PAGE_TITLE).toBe("my-usage");
	});

	it("names the cost and a fixed window, ahead of the page's name", () => {
		expect(pageTitle(412.1, "30d", null)).toBe(
			"$412.10 · Last 30 days - my-usage",
		);
		expect(pageTitle(0, "today", null)).toBe("$0.00 · Today - my-usage");
	});

	it("names a custom range by its two days", () => {
		expect(pageTitle(11, { from: "2026-03-01", to: "2026-03-10" }, null)).toBe(
			"$11.00 · 2026-03-01 to 2026-03-10 - my-usage",
		);
	});

	it("names the chosen source as people say it, after the window", () => {
		expect(pageTitle(412.1, "30d", "claude")).toBe(
			"$412.10 · Last 30 days · Claude Code - my-usage",
		);
		expect(
			pageTitle(3, { from: "2026-03-01", to: "2026-03-10" }, "codex"),
		).toBe("$3.00 · 2026-03-01 to 2026-03-10 · Codex - my-usage");
	});

	it("writes the cost as the page's tiles do, keeping the comma", () => {
		expect(pageTitle(12345.678, "90d", null)).toBe(
			"$12,345.68 · Last 90 days - my-usage",
		);
	});
});
