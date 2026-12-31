// @vitest-environment jsdom
import {
	act,
	cleanup,
	fireEvent,
	render,
	screen,
	within,
} from "@testing-library/react";
import { StrictMode } from "react";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import type { ModelTotals, SessionTotals } from "../../usage-payload";
import { sourceLabel } from "../../usage-source";
import { expectNoAxeViolations } from "../a11y.fixtures.js";
import { SORTABLE_SESSIONS } from "../lib/sessions.fixtures.js";
import {
	DESKTOP,
	PHONE,
	restoreScreenWidthAfterEach,
	setScreenWidth,
} from "../screenWidth.fixtures.js";
import { pressKey } from "../sortPress.fixtures.js";
import { SessionsSection } from "./SessionsSection";

afterEach(cleanup);
// The sort is kept in the address (myusage-gow.74): every test starts from a bare one, on a fresh
// history entry, so a count of entries can see a push that a test earlier left room for.
beforeEach(() => {
	window.history.pushState(null, "", "/");
});
restoreScreenWidthAfterEach();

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
	// One response unless a test says otherwise: it ended when it started.
	end: over.start ?? new Date(2026, 8, 19, 9, 5).toISOString(),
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
		end: new Date(2026, 8, 19, 11, 42).toISOString(),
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
		end: new Date(2026, 8, 18, 14, 30).toISOString(),
		responses: 3,
		tokens: 900,
		notionalCost: 0.25,
		models: [model("gamma", { responses: 3, tokens: 900, notionalCost: 0.25 })],
	}),
];

// Brackets tell the page key (what labelFor receives) from the bare model name.
const labelFor = (key: string) => `[${key}]`;

const renderSection = (
	sessions: SessionTotals[] = SESSIONS,
	sessionCount = sessions.length,
) =>
	render(
		<SessionsSection
			sessions={sessions}
			sessionCount={sessionCount}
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

	it("shows a worktree session under its repository's label in the table, and its full path in the drawer", () => {
		const worktree = "/home/me/code/app/.claude/worktrees/fix-1";
		renderSection([session("ses_wt", { project: worktree })]);
		const row = bodyRows()[0] as HTMLElement;
		expect(cells(row)[2]).toBe("code/app");
		expect(section().textContent).not.toContain("worktrees");
		const button = within(row).getByRole("button");
		fireEvent.click(button);
		expect(screen.getByRole("dialog").textContent).toContain(
			`Claude Code session ses_wt in ${worktree}`,
		);
	});

	it("says there is nothing to show when the window has no sessions, and nothing more: only the heading and that one line", () => {
		renderSection([], 0);
		expect(screen.queryByRole("table")).toBeNull();
		expect(section().querySelectorAll("p")).toHaveLength(1);
		expect(section().textContent).toBe(
			"SessionsNo usage recorded in this window.",
		);
	});

	it("says what the table is over and that no message text is read", () => {
		renderSection();
		expect(section().textContent).toContain("Last 30 days");
		expect(section().textContent).toContain("never message text");
	});

	describe("the note says how many sessions the window had", () => {
		const many = (n: number) =>
			Array.from({ length: n }, (_, i) => session(`ses_${i}`));
		const note = () =>
			screen.getByText(/counting only the responses/).textContent ?? "";

		it("names the ten listed and the sessions the window had when the table is cut", () => {
			renderSection(many(10), 14);
			expect(note()).toContain(
				"Last 30 days: the 10 costliest of 14 sessions, counting only the responses inside the window.",
			);
		});

		it("says a sort reorders only the ten listed when the table is cut", () => {
			renderSection(many(10), 14);
			expect(note()).toContain(
				"inside the window. A sort reorders only the 10 listed. Click a row",
			);
		});

		it("says all of them, and nothing about a sort, when the window had no more than the ten", () => {
			renderSection(many(7), 7);
			expect(note()).toContain(
				"Last 30 days: all 7 sessions, counting only the responses inside the window.",
			);
			expect(note()).not.toContain("costliest of");
			expect(note()).not.toContain("reorders");
			expect(note()).toContain("inside the window. Click a row");
			cleanup();
			renderSection(many(10), 10);
			expect(note()).toContain("Last 30 days: all 10 sessions, counting");
			expect(note()).not.toContain("reorders");
		});

		it("says a window of one session had one session", () => {
			renderSection(many(1), 1);
			expect(note()).toContain("Last 30 days: all 1 session, counting");
		});

		it("prints the count with thousands separators", () => {
			renderSection(many(10), 1_234);
			expect(note()).toContain("the 10 costliest of 1,234 sessions");
		});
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

		describe("when the session started and ended (myusage-gow.79)", () => {
			const drawerText = (sessions: SessionTotals[]) => {
				renderSection(sessions);
				open(0);
				return screen.getByRole("dialog").textContent ?? "";
			};
			const local = (
				month: number,
				day: number,
				hour: number,
				minute: number,
				second = 0,
			) => new Date(2026, month - 1, day, hour, minute, second).toISOString();

			it("reads start, the end's time and the length for a session that ended the same local day", () => {
				// SESSIONS[0] runs 09:05 to 11:42 on 2026-09-19.
				expect(drawerText(SESSIONS)).toContain(
					"2026-09-19 09:05 to 11:42 (2 h 37 min)",
				);
			});

			it("gives the end its date when its local day is not the start's", () => {
				const text = drawerText([
					session("ses_over", {
						start: local(9, 19, 23, 10),
						end: local(9, 20, 1, 40),
						responses: 4,
					}),
				]);
				expect(text).toContain(
					"2026-09-19 23:10 to 2026-09-20 01:40 (2 h 30 min)",
				);
			});

			it("counts a length of a day or more in hours", () => {
				const text = drawerText([
					session("ses_long", {
						start: local(9, 18, 9, 0),
						end: local(9, 19, 11, 0),
						responses: 9,
					}),
				]);
				expect(text).toContain(
					"2026-09-18 09:00 to 2026-09-19 11:00 (26 h 0 min)",
				);
			});

			it("says 'under a minute' for responses seconds apart", () => {
				const text = drawerText([
					session("ses_quick", {
						start: local(9, 19, 9, 5, 0),
						end: local(9, 19, 9, 5, 45),
						responses: 2,
					}),
				]);
				expect(text).toContain("2026-09-19 09:05 to 09:05 (under a minute)");
			});

			it("shows the start alone, with no end and no length, for a session with one response", () => {
				const text = drawerText([session("ses_one", { responses: 1 })]);
				expect(text).toContain("2026-09-19 09:05");
				expect(text).not.toContain(" to ");
				expect(text).not.toContain("under a minute");
				expect(text).not.toMatch(/\d+ min\b/);
				expect(text).not.toMatch(/\d+ h\b/);
			});

			it("leaves the table's columns and cells as they were: no end or length in a row", () => {
				renderSection(SESSIONS);
				expect(bodyRows().map((row) => cells(row)[0])).toEqual([
					"2026-09-19 09:05",
					"2026-09-18 14:30",
				]);
				expect(section().textContent).not.toContain("2 h 37 min");
			});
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

		it("names each row's button by its start, source, project and action, and shows only the start", () => {
			renderSection();
			const names = bodyRows().map((row) =>
				within(row).getByRole("button").getAttribute("aria-label"),
			);
			expect(names).toEqual([
				"2026-09-19 09:05, Claude Code, code/app, show session details",
				"2026-09-18 14:30, Codex, unknown, show session details",
			]);
			expect(
				bodyRows().map((row) => within(row).getByRole("button").textContent),
			).toEqual(["2026-09-19 09:05", "2026-09-18 14:30"]);
		});

		it("finds each of two clashing rows by its own name and opens its own drawer", () => {
			const clashing = [session("aaaa1111-0000"), session("bbbb2222-0000")];
			renderSection(clashing);
			const nameFor = (id: string) =>
				`2026-09-19 09:05, Claude Code, code/app, ${id}, show session details`;
			fireEvent.click(
				screen.getByRole("button", { name: nameFor("bbbb2222") }),
			);
			expect(
				screen.getByRole("dialog", { name: "Session bbbb2222-0000" }),
			).toBeTruthy();
			fireEvent.click(
				screen.getByRole("button", { name: nameFor("aaaa1111") }),
			);
			expect(
				screen.getByRole("dialog", { name: "Session aaaa1111-0000" }),
			).toBeTruthy();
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
						sessionCount={SESSIONS.length}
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
					sessionCount={1}
					labelFor={labelFor}
					windowLabel="Last 7 days"
				/>,
			);
			expect(screen.queryByRole("dialog")).toBeNull();
		});
	});
});

const SORTABLE = SORTABLE_SESSIONS;

// Each session's Responses and Tokens cells tell the rows apart: no two share both.
const BY_FIGURES: Record<string, string> = {
	"10|500": "s1",
	"30|100": "s2",
	"20|900": "s3",
	"20|300": "s4",
	"5|100": "a5",
};
const shown = () =>
	bodyRows().map(
		(row) => BY_FIGURES[`${cells(row)[4]}|${cells(row)[5]}`] as string,
	);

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
		expect(shown()).toEqual(["s1", "s2", "s3", "s4", "a5"]);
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

	it.each([
		["Start", "descending", ["s2", "s3", "a5", "s4", "s1"]],
		["Source", "ascending", ["s2", "s4", "s1", "a5", "s3"]],
		["Project", "ascending", ["s2", "a5", "s3", "s4", "s1"]],
		["Responses", "descending", ["s2", "s3", "s4", "s1", "a5"]],
		["Tokens", "descending", ["s3", "s1", "s4", "s2", "a5"]],
		["Notional cost", "descending", ["s1", "s2", "s3", "s4", "a5"]],
	] as const)(
		"sorts by %s on the first press (newest first, A to Z for text, largest first), keeping ties costliest first",
		(name, aria, expected) => {
			renderSection(SORTABLE);
			fireEvent.click(sortButton(name));
			expect(header(name).getAttribute("aria-sort")).toBe(aria);
			expect(shown()).toEqual(expected);
		},
	);

	it("reverses Start on the next press, ties still costliest first, and the press after goes back to the first order", () => {
		renderSection(SORTABLE);
		fireEvent.click(sortButton("Start"));
		expect(shown()).toEqual(["s2", "s3", "a5", "s4", "s1"]);
		fireEvent.click(sortButton("Start"));
		expect(header("Start").getAttribute("aria-sort")).toBe("ascending");
		expect(shown()).toEqual(["s1", "s4", "s3", "a5", "s2"]);
		fireEvent.click(sortButton("Start"));
		expect(header("Start").getAttribute("aria-sort")).toBe("descending");
		expect(shown()).toEqual(["s2", "s3", "a5", "s4", "s1"]);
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

	it("has no axe violation with a column sorted, with the drawer open", async () => {
		const view = renderSection(SORTABLE);
		fireEvent.click(sortButton("Source"));
		await expectNoAxeViolations(view.container);
		fireEvent.click(sortButton("Source"));
		fireEvent.click(within(bodyRows()[0] as HTMLElement).getByRole("button"));
		await expectNoAxeViolations(view.container);
	}, 20_000);
});

describe("SessionsSection, narrow screens", () => {
	const scroller = () =>
		screen.getByRole("region", { name: "Costliest sessions, scrollable" });

	it("sits its table in a sideways scroller named for the table", () => {
		renderSection(SORTABLE);
		expect(scroller().style.overflowX).toBe("auto");
		expect(
			within(scroller()).getByRole("table", { name: "Costliest sessions" }),
		).toBeTruthy();
	});

	it.each([
		["a phone's", "0", PHONE],
		["a desktop's", null, DESKTOP],
	])("%s width gives the scroller tabindex %s", (_screen, tabindex, width) => {
		setScreenWidth(width);
		renderSection(SORTABLE);
		expect(scroller().getAttribute("tabindex")).toBe(tabindex);
	});

	it("has no axe violation on a phone, with the scroller a tab stop", async () => {
		setScreenWidth(PHONE);
		const view = renderSection(SORTABLE);
		await expectNoAxeViolations(view.container);
	}, 20_000);
});

// The table's sort is kept in the address (myusage-gow.74), as `sessions=<column>.<asc|desc>`, so a
// pick of another window or source (which unmounts the section), a refresh and a reload keep it.
describe("SessionsSection: the sort kept in the address", () => {
	const at = (search: string) =>
		window.history.replaceState(null, "", `/${search}`);
	const popstate = () =>
		act(() => {
			window.dispatchEvent(new PopStateEvent("popstate"));
		});

	it("opens sorted as the address says: aria-sort on the header and the rows in that order", () => {
		at("?sessions=tokens.desc");
		renderSection(SORTABLE);
		expect(header("Tokens").getAttribute("aria-sort")).toBe("descending");
		expect(shown()).toEqual(["s3", "s1", "s4", "s2", "a5"]);
		cleanup();
		at("?sessions=tokens.asc");
		renderSection(SORTABLE);
		expect(header("Tokens").getAttribute("aria-sort")).toBe("ascending");
		expect(shown()).toEqual(["s2", "a5", "s4", "s1", "s3"]);
	});

	it("a press writes the sort on the same history entry, and every other parameter stays", () => {
		at("?window=7d&source=claude&keep=1#sessions");
		renderSection(SORTABLE);
		const entries = window.history.length;
		fireEvent.click(sortButton("Tokens"));
		expect(window.location.search).toBe(
			"?window=7d&source=claude&keep=1&sessions=tokens.desc",
		);
		expect(window.location.hash).toBe("#sessions");
		expect(window.history.length).toBe(entries);
		expect(shown()).toEqual(["s3", "s1", "s4", "s2", "a5"]);
		fireEvent.click(sortButton("Tokens"));
		expect(window.location.search).toBe(
			"?window=7d&source=claude&keep=1&sessions=tokens.asc",
		);
		expect(window.history.length).toBe(entries);
		expect(header("Tokens").getAttribute("aria-sort")).toBe("ascending");
		expect(shown()).toEqual(["s2", "a5", "s4", "s1", "s3"]);
	});

	it("a press leaves another table's sort in the address", () => {
		at("?projects=tokens.desc");
		renderSection(SORTABLE);
		fireEvent.click(sortButton("Tokens"));
		expect(window.location.search).toBe(
			"?projects=tokens.desc&sessions=tokens.desc",
		);
	});

	it("the default order writes no parameter: the bare address stays bare", () => {
		renderSection(SORTABLE);
		expect(window.location.search).toBe("");
		expect(shown()).toEqual(["s1", "s2", "s3", "s4", "a5"]);
		for (const cell of screen.getAllByRole("columnheader")) {
			expect(cell.getAttribute("aria-sort")).toBeNull();
		}
	});

	it("a popstate alone reorders the rows and moves aria-sort", () => {
		renderSection(SORTABLE);
		expect(shown()).toEqual(["s1", "s2", "s3", "s4", "a5"]);
		at("?sessions=tokens.desc");
		popstate();
		expect(header("Tokens").getAttribute("aria-sort")).toBe("descending");
		expect(shown()).toEqual(["s3", "s1", "s4", "s2", "a5"]);
		at("?sessions=tokens.asc");
		popstate();
		expect(header("Tokens").getAttribute("aria-sort")).toBe("ascending");
		expect(shown()).toEqual(["s2", "a5", "s4", "s1", "s3"]);
		at("");
		popstate();
		expect(header("Tokens").getAttribute("aria-sort")).toBeNull();
		expect(shown()).toEqual(["s1", "s2", "s3", "s4", "a5"]);
	});

	it.each([
		"?sessions=bogus.desc",
		"?sessions=tokens.up",
		"?sessions=tokens",
		"?sessions=",
	])(
		"%s opens in the default order, with no header sorted, and leaves the address alone",
		(search) => {
			at(`${search}&window=7d`);
			const entries = window.history.length;
			renderSection(SORTABLE);
			expect(shown()).toEqual(["s1", "s2", "s3", "s4", "a5"]);
			for (const cell of screen.getAllByRole("columnheader")) {
				expect(cell.getAttribute("aria-sort")).toBeNull();
			}
			expect(window.location.search).toBe(`${search}&window=7d`);
			expect(window.history.length).toBe(entries);
		},
	);

	it("a section mounted afresh (as the dashboard is at every window pick) opens on the sort chosen", () => {
		const first = renderSection(SORTABLE);
		fireEvent.click(sortButton("Tokens"));
		first.unmount();
		renderSection(SORTABLE);
		expect(header("Tokens").getAttribute("aria-sort")).toBe("descending");
		expect(shown()).toEqual(["s3", "s1", "s4", "s2", "a5"]);
	});
});
