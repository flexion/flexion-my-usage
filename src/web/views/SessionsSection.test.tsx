// @vitest-environment jsdom
import {
	cleanup,
	fireEvent,
	render,
	screen,
	within,
} from "@testing-library/react";
import { StrictMode } from "react";
import { afterEach, describe, expect, it } from "vitest";
import {
	type ModelTotals,
	type SessionTotals,
	TOP_SESSIONS,
} from "../../usage-payload";
import { sourceLabel } from "../../usage-source";
import { expectNoAxeViolations } from "../a11y.fixtures.js";
import { pressKey } from "../sortPress.fixtures.js";
import { SessionsSection } from "./SessionsSection";

afterEach(cleanup);

const model = (name: string, over: Partial<ModelTotals> = {}): ModelTotals => ({
	provider: "p",
	model: name,
	responses: 1,
	tokens: 1,
	unpricedTokens: 0,
	notionalCost: 0,
	...over,
});

const session = (
	sessionId: string,
	over: Partial<SessionTotals> = {},
): SessionTotals => ({
	sessionId,
	source: "claude",
	project: "/home/me/code/app",
	start: new Date(2026, 8, 19, 9, 5).toISOString(),
	responses: 1,
	tokens: 1,
	notionalCost: 0,
	models: [model("alpha")],
	...over,
});

const SESSIONS: SessionTotals[] = [
	session("ses_big", {
		source: "claude",
		project: "/home/me/deep/code/app",
		start: new Date(2026, 8, 19, 9, 5).toISOString(),
		responses: 1_234,
		tokens: 2_500_000,
		notionalCost: 7.5,
		models: [
			model("alpha", {
				responses: 1_000,
				tokens: 2_000_000,
				unpricedTokens: 0,
				notionalCost: 7,
			}),
			model("beta", {
				responses: 234,
				tokens: 500_000,
				unpricedTokens: 500_000,
				notionalCost: 0.5,
			}),
		],
	}),
	session("ses_small", {
		source: "codex",
		project: "unknown",
		start: new Date(2026, 8, 18, 14, 30).toISOString(),
		responses: 3,
		tokens: 900,
		notionalCost: 0.25,
		models: [model("gamma", { responses: 3, tokens: 900, notionalCost: 0.25 })],
	}),
];

// Brackets tell the page key (what labelFor receives) from the bare model name.
const labelFor = (key: string) => `[${key}]`;

const renderSection = (sessions: SessionTotals[] = SESSIONS) =>
	render(
		<SessionsSection
			sessions={sessions}
			labelFor={labelFor}
			windowLabel="Last 30 days"
		/>,
	);

const section = () => screen.getByRole("region", { name: "Sessions" });

const bodyRows = () => screen.getAllByRole("row").slice(1);

const cells = (row: HTMLElement) =>
	within(row)
		.getAllByRole("cell")
		.map((cell) => cell.textContent);

describe("SessionsSection", () => {
	it("lists each session with its start, source, project, models, responses, tokens and cost", () => {
		renderSection();
		expect(screen.getByRole("heading", { name: "Sessions" })).toBeTruthy();
		const rows = screen.getAllByRole("row");
		expect(
			within(rows[0] as HTMLElement)
				.getAllByRole("columnheader")
				.map((cell) => cell.textContent),
		).toEqual([
			"Start",
			"Source",
			"Project",
			"Models",
			"Responses",
			"Tokens",
			"Notional cost",
		]);
		expect(bodyRows().map(cells)).toEqual([
			[
				"2026-09-19 09:05",
				"Claude Code",
				"code/app",
				"[p/alpha], [p/beta]",
				"1,234",
				"2.50M",
				"$7.50",
			],
			[
				"2026-09-18 14:30",
				"Codex",
				"unknown",
				"[p/gamma]",
				"3",
				"900",
				"$0.25",
			],
		]);
	});

	it("shows a project by its last two segments, with the full path on hover", () => {
		renderSection();
		const label = screen.getByText("code/app");
		expect(label.getAttribute("title")).toBe("/home/me/deep/code/app");
		expect(section().textContent).not.toContain("/home/me");
	});

	it("says there is nothing to show when the window has no sessions", () => {
		renderSection([]);
		expect(screen.queryByRole("table")).toBeNull();
		expect(section().textContent).toContain(
			"No usage recorded in this window.",
		);
	});

	it("says what the table is over and that no message text is read", () => {
		renderSection();
		expect(section().textContent).toContain("Last 30 days");
		expect(section().textContent).toContain("never message text");
	});

	it("names each source as the rest of the page does, one name per source", () => {
		renderSection([
			session("a", { source: "claude" }),
			session("b", { source: "codex" }),
			session("c", { source: "opencode" }),
		]);
		const names = bodyRows().map((row) => cells(row)[1]);
		expect(names).toEqual([
			sourceLabel("claude"),
			sourceLabel("codex"),
			sourceLabel("opencode"),
		]);
		expect(new Set(names).size).toBe(3);
	});

	it("shows a source the page does not know as its id, in the table and the drawer", () => {
		renderSection([session("ses_x", { source: "zed", project: "/home/me/p" })]);
		expect(cells(bodyRows()[0] as HTMLElement)[1]).toBe("zed");
		fireEvent.click(bodyRows()[0] as HTMLElement);
		expect(screen.getByRole("dialog").textContent).toContain(
			"zed session ses_x in /home/me/p",
		);
	});

	describe("the session drawer", () => {
		const open = (row: number) => {
			const button = within(bodyRows()[row] as HTMLElement).getByRole("button");
			button.focus();
			fireEvent.click(button);
			return button;
		};

		it("opens beside the table with the session's totals, source, project and models, each with its responses", () => {
			renderSection();
			expect(screen.queryByRole("dialog")).toBeNull();
			open(0);
			const dialog = screen.getByRole("dialog", { name: "Session ses_big" });
			expect(
				within(dialog).getByRole("heading", { level: 3 }).textContent,
			).toBe("2026-09-19 09:05 - $7.50, 2.50M tokens, 1,234 responses");
			expect(dialog.textContent).toContain(
				"Claude Code session ses_big in /home/me/deep/code/app",
			);
			expect(
				within(within(dialog).getByRole("list", { name: "Models" }))
					.getAllByRole("listitem")
					.map((li) => li.textContent),
			).toEqual([
				"[p/alpha]1,000 responses2.00M tokens$7.00",
				"[p/beta]234 responses500.0k tokens (500.0k unpriced)$0.50",
			]);
		});

		it("opens from a click anywhere on the row", () => {
			renderSection();
			fireEvent.click(bodyRows()[1] as HTMLElement);
			expect(
				screen.getByRole("dialog", { name: "Session ses_small" }),
			).toBeTruthy();
		});

		it("marks only the open row's button as expanded", () => {
			renderSection();
			const expanded = () =>
				bodyRows().map((row) =>
					within(row).getByRole("button").getAttribute("aria-expanded"),
				);
			expect(expanded()).toEqual(["false", "false"]);
			open(0);
			expect(expanded()).toEqual(["true", "false"]);
			open(1);
			expect(expanded()).toEqual(["false", "true"]);
			open(1);
			expect(expanded()).toEqual(["false", "false"]);
		});

		it("tells apart two sessions that share an id across sources", () => {
			const sessions = [
				session("ses_same", {
					source: "claude",
					start: new Date(2026, 8, 19, 9, 5).toISOString(),
				}),
				session("ses_same", {
					source: "codex",
					project: "/home/me/other",
					start: new Date(2026, 8, 18, 14, 30).toISOString(),
				}),
			];
			renderSection(sessions);
			open(1);
			expect(
				bodyRows().map((row) =>
					within(row).getByRole("button").getAttribute("aria-expanded"),
				),
			).toEqual(["false", "true"]);
			expect(screen.getByRole("dialog").textContent).toContain(
				"Codex session ses_same in /home/me/other",
			);
		});

		it("swaps to another session, and closes when the open one is clicked again", () => {
			renderSection();
			open(0);
			open(1);
			expect(screen.getAllByRole("dialog")).toHaveLength(1);
			expect(screen.getByRole("dialog").getAttribute("aria-label")).toBe(
				"Session ses_small",
			);
			open(1);
			expect(screen.queryByRole("dialog")).toBeNull();
		});

		it("closes with its Close button and with Escape, each time returning focus to the row's button", () => {
			renderSection();
			const opener = open(0);
			fireEvent.click(screen.getByRole("button", { name: "Close" }));
			expect(screen.queryByRole("dialog")).toBeNull();
			expect(document.activeElement).toBe(opener);
			open(0);
			expect(document.activeElement).toBe(
				screen.getByRole("button", { name: "Close" }),
			);
			fireEvent.keyDown(document, { key: "Escape" });
			expect(screen.queryByRole("dialog")).toBeNull();
			expect(document.activeElement).toBe(opener);
		});

		it("returns focus to the row's button under StrictMode, which runs each effect twice", () => {
			render(
				<StrictMode>
					<SessionsSection
						sessions={SESSIONS}
						labelFor={labelFor}
						windowLabel="Last 30 days"
					/>
				</StrictMode>,
			);
			const opener = open(0);
			expect(document.activeElement).toBe(
				screen.getByRole("button", { name: "Close" }),
			);
			fireEvent.click(screen.getByRole("button", { name: "Close" }));
			expect(screen.queryByRole("dialog")).toBeNull();
			expect(document.activeElement).toBe(opener);
		});

		it("returns focus to the table when the drawer was opened by a click that focused nothing, rather than dropping it to the page", () => {
			renderSection();
			expect(document.activeElement).toBe(document.body);
			fireEvent.click(bodyRows()[1] as HTMLElement);
			fireEvent.keyDown(document, { key: "Escape" });
			expect(screen.queryByRole("dialog")).toBeNull();
			expect(document.activeElement).toBe(screen.getByRole("table"));
		});

		it("moves focus to Close when a click focused the table itself, as a browser does for a click on a cell, and returns it to the table on close", () => {
			renderSection();
			const table = screen.getByRole("table");
			table.focus();
			expect(document.activeElement).toBe(table);
			fireEvent.click(bodyRows()[1] as HTMLElement);
			expect(document.activeElement).toBe(
				screen.getByRole("button", { name: "Close" }),
			);
			fireEvent.click(screen.getByRole("button", { name: "Close" }));
			expect(document.activeElement).toBe(table);
		});

		it("is not offered for a session that is no longer in the list", () => {
			// App unmounts the dashboard when the window changes, so this is the prop contract
			// only: the drawer shows what the list says and nothing stale.
			const view = renderSection();
			open(0);
			view.rerender(
				<SessionsSection
					sessions={[SESSIONS[1] as SessionTotals]}
					labelFor={labelFor}
					windowLabel="Last 7 days"
				/>,
			);
			expect(screen.queryByRole("dialog")).toBeNull();
		});
	});
});

// Five sessions, costliest first, each column ranking them differently (see sessions.test.ts for
// the same set): the costliest, s1, is also the oldest, and s2 and s5 tie on tokens and project.
const day = (d: number) => new Date(2026, 8, d, 9, 0).toISOString();
const SORTABLE: SessionTotals[] = [
	session("s1", {
		source: "codex",
		project: "/w/zed/app",
		start: day(1),
		responses: 10,
		tokens: 500,
		notionalCost: 50,
	}),
	session("s2", {
		source: "claude",
		project: "/w/a/lib",
		start: day(20),
		responses: 30,
		tokens: 100,
		notionalCost: 40,
	}),
	session("s3", {
		source: "opencode",
		project: "/z/b/mid",
		start: day(15),
		responses: 20,
		tokens: 900,
		notionalCost: 30,
	}),
	session("s4", {
		source: "claude",
		project: "unknown",
		start: day(5),
		responses: 20,
		tokens: 300,
		notionalCost: 20,
	}),
	session("s5", {
		source: "codex",
		project: "/w/a/lib",
		start: day(14),
		responses: 5,
		tokens: 100,
		notionalCost: 10,
	}),
];

// Each session's Start cell, which is how the rows are told apart.
const START: Record<string, string> = {
	s1: "2026-09-01 09:00",
	s2: "2026-09-20 09:00",
	s3: "2026-09-15 09:00",
	s4: "2026-09-05 09:00",
	s5: "2026-09-14 09:00",
};
const ID_AT = Object.fromEntries(
	Object.entries(START).map(([id, at]) => [at, id]),
);
const shown = () => bodyRows().map((row) => ID_AT[cells(row)[0] as string]);

const header = (name: string) =>
	within(section()).getByRole("columnheader", { name });
const sortButton = (name: string) =>
	within(header(name)).getByRole("button", { name });
const SORTABLE_COLUMNS = [
	"Start",
	"Source",
	"Project",
	"Responses",
	"Tokens",
	"Notional cost",
] as const;

describe("SessionsSection, sorting", () => {
	it("starts costliest first with no header sorted", () => {
		renderSection(SORTABLE);
		expect(shown()).toEqual(["s1", "s2", "s3", "s4", "s5"]);
		for (const cell of screen.getAllByRole("columnheader")) {
			expect(cell.getAttribute("aria-sort")).toBeNull();
		}
	});

	it("makes a button of every header but Models, which is a list", () => {
		renderSection(SORTABLE);
		for (const name of SORTABLE_COLUMNS) {
			expect(within(header(name)).getAllByRole("button")).toHaveLength(1);
		}
		expect(within(header("Models")).queryByRole("button")).toBeNull();
	});

	it("names each header button by its visible text, before and after a press", () => {
		renderSection(SORTABLE);
		for (const name of SORTABLE_COLUMNS) {
			fireEvent.click(sortButton(name));
			expect(sortButton(name).textContent?.startsWith(name)).toBe(true);
			expect(sortButton(name).getAttribute("aria-label")).toBeNull();
		}
	});

	it.each([
		["Start", "descending", ["s2", "s3", "s5", "s4", "s1"]],
		["Source", "ascending", ["s2", "s4", "s1", "s5", "s3"]],
		["Project", "ascending", ["s2", "s5", "s3", "s4", "s1"]],
		["Responses", "descending", ["s2", "s3", "s4", "s1", "s5"]],
		["Tokens", "descending", ["s3", "s1", "s4", "s2", "s5"]],
		["Notional cost", "descending", ["s1", "s2", "s3", "s4", "s5"]],
	] as const)(
		"sorts by %s on the first press (newest first, A to Z for text, largest first), keeping ties costliest first",
		(name, aria, expected) => {
			renderSection(SORTABLE);
			fireEvent.click(sortButton(name));
			expect(header(name).getAttribute("aria-sort")).toBe(aria);
			expect(shown()).toEqual(expected);
		},
	);

	it.each([
		["Start", "ascending", ["s1", "s4", "s5", "s3", "s2"]],
		["Source", "descending", ["s3", "s1", "s5", "s2", "s4"]],
		["Project", "descending", ["s1", "s4", "s3", "s2", "s5"]],
		["Responses", "ascending", ["s5", "s1", "s3", "s4", "s2"]],
		["Tokens", "ascending", ["s2", "s5", "s4", "s1", "s3"]],
		["Notional cost", "ascending", ["s5", "s4", "s3", "s2", "s1"]],
	] as const)(
		"reverses %s on the next press, ties still costliest first",
		(name, aria, expected) => {
			renderSection(SORTABLE);
			fireEvent.click(sortButton(name));
			fireEvent.click(sortButton(name));
			expect(header(name).getAttribute("aria-sort")).toBe(aria);
			expect(shown()).toEqual(expected);
			fireEvent.click(sortButton(name));
			expect(shown()).not.toEqual(expected);
			expect(header(name).getAttribute("aria-sort")).not.toBe(aria);
		},
	);

	it("shows an arrow on the sorted header only, up for ascending and down for descending", () => {
		renderSection(SORTABLE);
		fireEvent.click(sortButton("Project"));
		expect(sortButton("Project").textContent).toContain("\u25B2");
		fireEvent.click(sortButton("Project"));
		expect(sortButton("Project").textContent).toContain("\u25BC");
		for (const name of SORTABLE_COLUMNS.filter((n) => n !== "Project")) {
			expect(sortButton(name).textContent).toBe(name);
		}
	});

	it("moves aria-sort to the header last pressed, and starts it at its own first direction", () => {
		renderSection(SORTABLE);
		fireEvent.click(sortButton("Tokens"));
		fireEvent.click(sortButton("Tokens"));
		fireEvent.click(sortButton("Start"));
		expect(header("Tokens").getAttribute("aria-sort")).toBeNull();
		expect(header("Start").getAttribute("aria-sort")).toBe("descending");
		fireEvent.click(sortButton("Tokens"));
		expect(header("Tokens").getAttribute("aria-sort")).toBe("descending");
	});

	it("puts the costliest session last after one press of Start, as it is also the oldest", () => {
		renderSection(SORTABLE);
		expect(shown()[0]).toBe("s1");
		fireEvent.click(sortButton("Start"));
		expect(shown().at(-1)).toBe("s1");
	});

	it.each([
		["Enter", "Enter"],
		["Space", " "],
	] as const)("sorts with %s and keeps focus on the header", (_name, key) => {
		renderSection(SORTABLE);
		pressKey(sortButton("Tokens"), key);
		expect(header("Tokens").getAttribute("aria-sort")).toBe("descending");
		expect(shown()[0]).toBe("s3");
		expect(document.activeElement).toBe(sortButton("Tokens"));
		pressKey(sortButton("Tokens"), key);
		expect(header("Tokens").getAttribute("aria-sort")).toBe("ascending");
		expect(shown()[0]).toBe("s2");
		expect(document.activeElement).toBe(sortButton("Tokens"));
	});

	it("shows the same sessions with the same figures in every order", () => {
		renderSection(SORTABLE);
		const key = (row: HTMLElement) => cells(row).join("|");
		const before = bodyRows().map(key).sort();
		for (const name of SORTABLE_COLUMNS) {
			for (let press = 0; press < 2; press += 1) {
				fireEvent.click(sortButton(name));
				expect(bodyRows().map(key).sort()).toEqual(before);
			}
		}
	});

	it("keeps the open drawer, and its row marked, when the rows are re-sorted", () => {
		renderSection(SORTABLE);
		fireEvent.click(within(bodyRows()[0] as HTMLElement).getByRole("button"));
		expect(screen.getByRole("dialog", { name: "Session s1" })).toBeTruthy();
		fireEvent.click(sortButton("Start"));
		expect(shown().at(-1)).toBe("s1");
		expect(screen.getByRole("dialog", { name: "Session s1" })).toBeTruthy();
		expect(
			bodyRows().map((row) =>
				within(row).getByRole("button").getAttribute("aria-expanded"),
			),
		).toEqual(["false", "false", "false", "false", "true"]);
		fireEvent.click(sortButton("Start"));
		expect(screen.getByRole("dialog", { name: "Session s1" })).toBeTruthy();
		expect(shown()[0]).toBe("s1");
	});

	it("opens the right session after a re-sort", () => {
		renderSection(SORTABLE);
		fireEvent.click(sortButton("Start"));
		fireEvent.click(bodyRows()[0] as HTMLElement);
		expect(screen.getByRole("dialog", { name: "Session s2" })).toBeTruthy();
	});

	it("still lists only the ten costliest, and says so, whatever the order", () => {
		const ten = Array.from({ length: TOP_SESSIONS }, (_, i) =>
			session(`t${i}`, {
				start: new Date(2026, 8, 1 + i, 9, 0).toISOString(),
				notionalCost: 100 - i,
				tokens: 10 * (i + 1),
			}),
		);
		renderSection(ten);
		const caption = "the costliest sessions";
		expect(section().textContent).toContain(caption);
		expect(bodyRows()).toHaveLength(TOP_SESSIONS);
		fireEvent.click(sortButton("Tokens"));
		expect(bodyRows()).toHaveLength(TOP_SESSIONS);
		expect(cells(bodyRows()[0] as HTMLElement)[0]).toBe("2026-09-10 09:00");
		fireEvent.click(sortButton("Start"));
		expect(bodyRows()).toHaveLength(TOP_SESSIONS);
		expect(cells(bodyRows()[0] as HTMLElement)[0]).toBe("2026-09-10 09:00");
		expect(cells(bodyRows().at(-1) as HTMLElement)[0]).toBe("2026-09-01 09:00");
		expect(section().textContent).toContain(caption);
	});

	it("has no axe violation with a column sorted, with the drawer open", async () => {
		const view = renderSection(SORTABLE);
		fireEvent.click(sortButton("Source"));
		await expectNoAxeViolations(view.container);
		fireEvent.click(sortButton("Source"));
		fireEvent.click(within(bodyRows()[0] as HTMLElement).getByRole("button"));
		await expectNoAxeViolations(view.container);
	}, 20_000);
});
