// @vitest-environment jsdom
import {
	act,
	cleanup,
	fireEvent,
	render,
	screen,
	within,
} from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { ProjectTotals } from "../../usage-payload";
import { expectNoAxeViolations } from "../a11y.fixtures.js";
import { PROJECT_TOP_N } from "../lib/projects";
import {
	tiedProjects,
	unlikeOrders,
	unlikeRankings,
} from "../lib/projects.fixtures.js";
import {
	DESKTOP,
	PHONE,
	restoreScreenWidthAfterEach,
	setScreenWidth,
} from "../screenWidth.fixtures.js";
import { pressKey } from "../sortPress.fixtures.js";
import { ProjectsSection } from "./ProjectsSection";

afterEach(cleanup);
// The sort is kept in the address (myusage-gow.74): every test starts from a bare one, on a fresh
// history entry, so a count of entries can see a push that a test earlier left room for.
beforeEach(() => {
	window.history.pushState(null, "", "/");
});
restoreScreenWidthAfterEach();

const total = (
	project: string,
	over: Partial<ProjectTotals> = {},
): ProjectTotals => ({
	project,
	responses: 1,
	tokens: 1,
	notionalCost: 0,
	...over,
});

const renderSection = (projects: ProjectTotals[]) =>
	render(<ProjectsSection projects={projects} windowLabel="Last 30 days" />);

const section = () => screen.getByRole("region", { name: "Projects" });

const cells = (row: HTMLElement) =>
	within(row)
		.getAllByRole("cell")
		.map((cell) => cell.textContent);

describe("ProjectsSection", () => {
	it("lists each project with its responses, tokens, notional cost and share of the cost", () => {
		renderSection([
			total("/home/me/code/app", {
				responses: 1_234,
				tokens: 2_500_000,
				notionalCost: 7.5,
			}),
			total("/home/me/code/lib", {
				responses: 3,
				tokens: 900,
				notionalCost: 2.5,
			}),
		]);
		expect(screen.getByRole("heading", { name: "Projects" })).toBeTruthy();
		const rows = screen.getAllByRole("row");
		expect(
			within(rows[0] as HTMLElement)
				.getAllByRole("columnheader")
				.map((cell) => cell.textContent),
		).toEqual(["Project", "Responses", "Tokens", "Notional cost", "Share"]);
		expect(rows.slice(1).map(cells)).toEqual([
			["code/app", "1,234", "2.50M", "$7.50", "75.0%"],
			["code/lib", "3", "900", "$2.50", "25.0%"],
		]);
	});

	it("shows only the last two segments of a path, with the full path on hover", () => {
		renderSection([total("/home/me/deep/er/code/app", { notionalCost: 1 })]);
		const label = screen.getByText("code/app");
		expect(label.getAttribute("title")).toBe("/home/me/deep/er/code/app");
		expect(section().textContent).not.toContain("/home/me");
	});

	it("folds the tail into a last Other row", () => {
		renderSection(
			Array.from({ length: PROJECT_TOP_N + 2 }, (_, i) =>
				total(`/w/p${i}`, { notionalCost: 100 - i }),
			),
		);
		const rows = screen.getAllByRole("row").slice(1);
		expect(rows).toHaveLength(PROJECT_TOP_N + 1);
		expect(cells(rows.at(-1) as HTMLElement).slice(0, 2)).toEqual([
			"Other",
			"2",
		]);
		expect(screen.queryByText("w/p9")).toBeNull();
	});

	it("keeps a real folder named Other apart from the Other row, across a re-render", () => {
		// Nine folders plus a real "/Other": the top eight are named, the last two fold into the
		// Other row, so "Other" is shown twice. Dropping the real folder's cost on the re-render
		// moves it down the table, which reorders the rows React has to keep apart.
		const data = (otherCost: number) => [
			total("/Other", { notionalCost: otherCost }),
			...Array.from({ length: PROJECT_TOP_N + 1 }, (_, i) =>
				total(`/w/p${i}`, { notionalCost: 100 - i }),
			),
		];
		const errors = vi.spyOn(console, "error").mockImplementation(() => {});
		try {
			const view = renderSection(data(1000));
			const labels = () =>
				screen
					.getAllByRole("row")
					.slice(1)
					.map((row) => cells(row)[0]);
			expect(labels()).toEqual([
				"Other",
				"w/p0",
				"w/p1",
				"w/p2",
				"w/p3",
				"w/p4",
				"w/p5",
				"w/p6",
				"Other",
			]);
			view.rerender(
				<ProjectsSection projects={data(95.5)} windowLabel="Last 30 days" />,
			);
			expect(labels()).toEqual([
				"w/p0",
				"w/p1",
				"w/p2",
				"w/p3",
				"w/p4",
				"Other",
				"w/p5",
				"w/p6",
				"Other",
			]);
			expect(errors).not.toHaveBeenCalled();
		} finally {
			errors.mockRestore();
		}
	});

	it("lists every folder path of a merged row on hover", () => {
		renderSection([
			total("/home/me/code/app", { notionalCost: 2 }),
			total("/work/code/app", { notionalCost: 1 }),
		]);
		const rows = screen.getAllByRole("row").slice(1);
		expect(rows).toHaveLength(1);
		expect(screen.getByText("code/app").getAttribute("title")).toBe(
			"/home/me/code/app\n/work/code/app",
		);
	});

	it("sums a repository's worktrees into its row, whose hover text lists every folder", () => {
		renderSection([
			total("/home/me/code/app", { notionalCost: 1, responses: 2, tokens: 10 }),
			total("/home/me/code/app/.claude/worktrees/a", {
				notionalCost: 2,
				responses: 3,
				tokens: 20,
			}),
			total("/home/me/code/app/.claude/worktrees/b", {
				notionalCost: 4,
				responses: 5,
				tokens: 30,
			}),
			total("/home/me/other/thing", { notionalCost: 3 }),
		]);
		const rows = screen.getAllByRole("row").slice(1);
		expect(rows.map(cells)).toEqual([
			["code/app", "10", "60", "$7.00", "70.0%"],
			["other/thing", "1", "1", "$3.00", "30.0%"],
		]);
		expect(screen.getByText("code/app").getAttribute("title")).toBe(
			[
				"/home/me/code/app",
				"/home/me/code/app/.claude/worktrees/a",
				"/home/me/code/app/.claude/worktrees/b",
			].join("\n"),
		);
	});

	it("shows no share when nothing in the window had a cost", () => {
		renderSection([total("/a/x"), total("/a/y")]);
		expect(
			screen
				.getAllByRole("row")
				.slice(1)
				.map((row) => cells(row).at(-1)),
		).toEqual(["-", "-"]);
	});

	it("says there is nothing to show when the window has no usage", () => {
		renderSection([]);
		expect(screen.queryByRole("table")).toBeNull();
		expect(section().textContent).toContain(
			"No usage recorded in this window.",
		);
	});

	it("says what the table is over and that only folder paths are read", () => {
		renderSection([total("/a/x", { notionalCost: 1 })]);
		expect(section().textContent).toContain("Last 30 days");
		expect(section().textContent).toContain("never file contents");
	});
});

// Twelve projects, costliest first. The cheapest, w/p11, has the most tokens and responses, so only
// a real sort by those puts it first. The folded view hides it in Other.
const twelve = (): ProjectTotals[] =>
	Array.from({ length: 12 }, (_, i) =>
		total(`/w/p${String(i).padStart(2, "0")}`, {
			notionalCost: 100 - i,
			responses: i === 11 ? 500 : 20 - i,
			tokens: i === 11 ? 900 : 10 * (12 - i),
		}),
	);

const labelsShown = () =>
	screen
		.getAllByRole("row")
		.slice(1)
		.map((row) => cells(row)[0]);

const header = (name: string) =>
	within(section()).getByRole("columnheader", { name });
const sortButton = (name: string) =>
	within(header(name)).getByRole("button", { name });
const showAll = () =>
	screen.getByRole("button", { name: /^Show all \d+ projects$/ });

describe("ProjectsSection, show all", () => {
	it("names the count on a button that replaces the Other row with its projects", () => {
		renderSection(twelve());
		const button = showAll();
		expect(button.textContent).toBe("Show all 12 projects");
		expect(button.getAttribute("aria-expanded")).toBe("false");
		expect(screen.queryByText("w/p09")).toBeNull();
		fireEvent.click(button);
		const expanded = screen.getByRole("button", { name: "Show top 8" });
		expect(expanded.getAttribute("aria-expanded")).toBe("true");
		expect(screen.queryByRole("button", { name: /Show all/ })).toBeNull();
		expect(labelsShown()).toHaveLength(12);
		expect(labelsShown()).not.toContain("Other");
	});

	it("reveals the ninth and later projects with their own figures", () => {
		renderSection(twelve());
		fireEvent.click(showAll());
		const rows = screen.getAllByRole("row").slice(1);
		expect(cells(rows[8] as HTMLElement)).toEqual([
			"w/p08",
			"12",
			"40",
			"$92.00",
			"8.1%",
		]);
		expect(cells(rows[11] as HTMLElement).slice(0, 3)).toEqual([
			"w/p11",
			"500",
			"900",
		]);
	});

	it("folds back to the top eight and Other with Show top 8", () => {
		renderSection(twelve());
		const before = labelsShown();
		fireEvent.click(showAll());
		fireEvent.click(screen.getByRole("button", { name: "Show top 8" }));
		expect(labelsShown()).toEqual(before);
		expect(labelsShown().at(-1)).toBe("Other");
		expect(showAll().getAttribute("aria-expanded")).toBe("false");
	});

	it("keeps focus on the button when it toggles", () => {
		renderSection(twelve());
		showAll().focus();
		fireEvent.click(showAll());
		expect(document.activeElement).toBe(
			screen.getByRole("button", { name: "Show top 8" }),
		);
	});

	it("counts projects after merging folders that share a label", () => {
		renderSection([
			...twelve(),
			total("/elsewhere/w/p00", { notionalCost: 1 }),
		]);
		expect(showAll().textContent).toBe("Show all 12 projects");
	});

	it("counts a repository's worktrees as one project, not one each", () => {
		// Nine repositories with a worktree apiece are eighteen folders but nine projects.
		renderSection(
			Array.from({ length: PROJECT_TOP_N + 1 }, (_, i) => [
				total(`/w/p${i}`, { notionalCost: 10 - i }),
				total(`/w/p${i}/.claude/worktrees/t`, { notionalCost: 1 }),
			]).flat(),
		);
		expect(showAll().textContent).toBe("Show all 9 projects");
	});

	it("shows no button when worktrees merge the window down to eight projects", () => {
		renderSection(
			Array.from({ length: PROJECT_TOP_N }, (_, i) => [
				total(`/w/p${i}`, { notionalCost: 10 - i }),
				total(`/w/p${i}/.claude/worktrees/t`, { notionalCost: 1 }),
			]).flat(),
		);
		expect(
			within(section()).queryByRole("button", { name: /Show (all|top)/ }),
		).toBeNull();
		expect(screen.queryByText("Other")).toBeNull();
	});

	it("shows no button when the window has eight projects or fewer", () => {
		renderSection(
			Array.from({ length: PROJECT_TOP_N }, (_, i) =>
				total(`/w/p${i}`, { notionalCost: 10 - i }),
			),
		);
		expect(
			within(section()).queryByRole("button", { name: /Show (all|top)/ }),
		).toBeNull();
		expect(screen.queryByText("Other")).toBeNull();
	});

	it("shows the button when there are nine projects", () => {
		renderSection(
			Array.from({ length: PROJECT_TOP_N + 1 }, (_, i) =>
				total(`/w/p${i}`, { notionalCost: 10 - i }),
			),
		);
		expect(showAll().textContent).toBe("Show all 9 projects");
	});
});

describe("ProjectsSection, sorting", () => {
	it("starts in the default order with no header sorted", () => {
		renderSection(twelve());
		for (const name of ["Project", "Responses", "Tokens", "Notional cost"]) {
			expect(header(name).getAttribute("aria-sort")).toBeNull();
		}
		expect(labelsShown().slice(0, 3)).toEqual(["w/p00", "w/p01", "w/p02"]);
		expect(header("Share").querySelector("button")).toBeNull();
	});

	it.each([
		["Project", "label", "ascending", "descending"],
		["Responses", "responses", "descending", "ascending"],
		["Tokens", "tokens", "descending", "ascending"],
		["Notional cost", "notionalCost", "descending", "ascending"],
	] as const)(
		"sorts every row by the %s header, then reverses, when each column ranks the rows differently",
		(name, key, first, second) => {
			renderSection(unlikeRankings());
			fireEvent.click(showAll());
			const order = unlikeOrders[key];
			// The first press: A to Z for Project, largest first for the figures.
			fireEvent.click(sortButton(name));
			expect(header(name).getAttribute("aria-sort")).toBe(first);
			expect(labelsShown()).toEqual(order);
			fireEvent.click(sortButton(name));
			expect(header(name).getAttribute("aria-sort")).toBe(second);
			expect(labelsShown()).toEqual([...order].reverse());
		},
	);

	it("sorts the eight named rows by the figure on the header, and leaves Other last", () => {
		renderSection(unlikeRankings());
		fireEvent.click(sortButton("Responses"));
		// The eight costliest are e, j, b, g, l, d, i and a; of those, most responses first.
		expect(labelsShown()).toEqual([
			"w/i",
			"w/g",
			"w/e",
			"w/a",
			"w/l",
			"w/j",
			"w/d",
			"w/b",
			"Other",
		]);
	});

	it("breaks a tie on the sorted figure by label, A to Z, in either direction", () => {
		renderSection(tiedProjects());
		for (const [name, desc, asc] of [
			["Notional cost", "w/a", "w/e"],
			["Responses", "w/a", "w/e"],
		] as const) {
			fireEvent.click(sortButton(name));
			expect(labelsShown()).toEqual([desc, "w/b", "w/c", "w/d", asc]);
			fireEvent.click(sortButton(name));
			expect(labelsShown()).toEqual([asc, "w/b", "w/c", "w/d", desc]);
		}
	});

	it("moves aria-sort to the header last pressed", () => {
		renderSection(twelve());
		fireEvent.click(sortButton("Tokens"));
		fireEvent.click(sortButton("Project"));
		expect(header("Tokens").getAttribute("aria-sort")).toBeNull();
		expect(header("Project").getAttribute("aria-sort")).toBe("ascending");
	});

	it.each([
		["Enter", "Enter"],
		["Space", " "],
	] as const)("sorts with %s and keeps focus on the header", (_name, key) => {
		renderSection(twelve());
		fireEvent.click(showAll());
		const button = sortButton("Tokens");
		expect(button.tagName).toBe("BUTTON");
		expect(button.getAttribute("type")).toBe("button");
		pressKey(button, key);
		expect(header("Tokens").getAttribute("aria-sort")).toBe("descending");
		expect(labelsShown()[0]).toBe("w/p11");
		expect(document.activeElement).toBe(sortButton("Tokens"));
		pressKey(sortButton("Tokens"), key);
		expect(header("Tokens").getAttribute("aria-sort")).toBe("ascending");
		expect(document.activeElement).toBe(sortButton("Tokens"));
	});

	it("keeps the sort across expanding and folding", () => {
		renderSection(twelve());
		fireEvent.click(sortButton("Tokens"));
		fireEvent.click(showAll());
		expect(header("Tokens").getAttribute("aria-sort")).toBe("descending");
		expect(labelsShown()[0]).toBe("w/p11");
		fireEvent.click(screen.getByRole("button", { name: "Show top 8" }));
		expect(header("Tokens").getAttribute("aria-sort")).toBe("descending");
	});

	it("folded, keeps Other last in every order, and sorts the eight named rows", () => {
		renderSection(twelve());
		for (const name of ["Project", "Responses", "Tokens", "Notional cost"]) {
			fireEvent.click(sortButton(name));
			expect(labelsShown().at(-1)).toBe("Other");
			expect(labelsShown()).toHaveLength(9);
			fireEvent.click(sortButton(name));
			expect(labelsShown().at(-1)).toBe("Other");
		}
		fireEvent.click(sortButton("Tokens"));
		fireEvent.click(sortButton("Tokens"));
		expect(labelsShown()).toEqual([
			"w/p07",
			"w/p06",
			"w/p05",
			"w/p04",
			"w/p03",
			"w/p02",
			"w/p01",
			"w/p00",
			"Other",
		]);
	});

	it("keeps each row's share with it", () => {
		renderSection(twelve());
		fireEvent.click(showAll());
		const shares = () =>
			new Map(
				screen
					.getAllByRole("row")
					.slice(1)
					.map((row) => [cells(row)[0], cells(row)[4]]),
			);
		const before = shares();
		fireEvent.click(sortButton("Tokens"));
		expect(shares()).toEqual(before);
	});

	it("adds up to the window's totals folded or expanded, in any order", () => {
		const window = twelve();
		const sumOf = (key: keyof ProjectTotals) =>
			window.reduce((acc, row) => acc + (row[key] as number), 0);
		const shownTotals = () => {
			const rows = screen.getAllByRole("row").slice(1);
			const column = (at: number) =>
				rows.reduce(
					(acc, row) => acc + Number(cells(row)[at]?.replace(/[^\d.]/g, "")),
					0,
				);
			return {
				responses: column(1),
				tokens: column(2),
				cost: column(3),
			};
		};
		renderSection(window);
		const expectedResponses = sumOf("responses");
		const expectedTokens = sumOf("tokens");
		const expectedCost = sumOf("notionalCost");
		for (const expanded of [false, true]) {
			if (expanded) fireEvent.click(showAll());
			for (const name of ["Project", "Responses", "Tokens", "Notional cost"]) {
				fireEvent.click(sortButton(name));
				expect(shownTotals()).toEqual({
					responses: expectedResponses,
					tokens: expectedTokens,
					cost: expectedCost,
				});
			}
		}
	}, 20_000); // re-reading the table twice per press is slow under load and coverage
});

describe("ProjectsSection, accessibility", () => {
	it("has no axe violation folded, expanded, or sorted", async () => {
		const view = renderSection(twelve());
		await expectNoAxeViolations(view.container);
		fireEvent.click(showAll());
		fireEvent.click(sortButton("Tokens"));
		await expectNoAxeViolations(view.container);
	}, 20_000);
});

describe("ProjectsSection, narrow screens", () => {
	const scroller = () =>
		screen.getByRole("region", { name: "Usage by project, scrollable" });

	it("sits its table in a sideways scroller named for the table", () => {
		renderSection(twelve());
		expect(scroller().style.overflowX).toBe("auto");
		expect(
			within(scroller()).getByRole("table", { name: "Usage by project" }),
		).toBeTruthy();
	});

	it.each([
		["a phone's", "0", PHONE],
		["a desktop's", null, DESKTOP],
	])("%s width gives the scroller tabindex %s", (_screen, tabindex, width) => {
		setScreenWidth(width);
		renderSection(twelve());
		expect(scroller().getAttribute("tabindex")).toBe(tabindex);
	});

	it("has no axe violation on a phone, with the scroller a tab stop", async () => {
		setScreenWidth(PHONE);
		const view = renderSection(twelve());
		await expectNoAxeViolations(view.container);
	}, 20_000);
});

// The table's sort is kept in the address (myusage-gow.74), as `projects=<column>.<asc|desc>`, so a
// pick of another window or source (which unmounts the section), a refresh and a reload keep it.
describe("ProjectsSection: the sort kept in the address", () => {
	const at = (search: string) =>
		window.history.replaceState(null, "", `/${search}`);
	const popstate = () =>
		act(() => {
			window.dispatchEvent(new PopStateEvent("popstate"));
		});
	// Every project as its own row, so each column ranks all twelve differently.
	const openUnlike = () => {
		const rendered = renderSection(unlikeRankings());
		fireEvent.click(showAll());
		return rendered;
	};

	it("opens sorted as the address says: aria-sort on the header and the rows in that order", () => {
		at("?projects=tokens.desc");
		openUnlike();
		expect(header("Tokens").getAttribute("aria-sort")).toBe("descending");
		expect(labelsShown()).toEqual(unlikeOrders.tokens);
		cleanup();
		at("?projects=tokens.asc");
		openUnlike();
		expect(header("Tokens").getAttribute("aria-sort")).toBe("ascending");
		expect(labelsShown()).toEqual([...unlikeOrders.tokens].reverse());
	});

	it("a press writes the sort on the same history entry, and every other parameter stays", () => {
		at("?window=7d&source=claude&keep=1#projects");
		openUnlike();
		const entries = window.history.length;
		fireEvent.click(sortButton("Tokens"));
		expect(window.location.search).toBe(
			"?window=7d&source=claude&keep=1&projects=tokens.desc",
		);
		expect(window.location.hash).toBe("#projects");
		expect(window.history.length).toBe(entries);
		expect(labelsShown()).toEqual(unlikeOrders.tokens);
		fireEvent.click(sortButton("Tokens"));
		expect(window.location.search).toBe(
			"?window=7d&source=claude&keep=1&projects=tokens.asc",
		);
		expect(window.history.length).toBe(entries);
		expect(header("Tokens").getAttribute("aria-sort")).toBe("ascending");
		expect(labelsShown()).toEqual([...unlikeOrders.tokens].reverse());
	});

	it("a press leaves another table's sort in the address", () => {
		at("?sessions=tokens.desc");
		openUnlike();
		fireEvent.click(sortButton("Tokens"));
		expect(window.location.search).toBe(
			"?sessions=tokens.desc&projects=tokens.desc",
		);
	});

	it("the default order writes no parameter: the bare address stays bare", () => {
		openUnlike();
		expect(window.location.search).toBe("");
		expect(labelsShown()).toEqual(unlikeOrders.notionalCost);
		for (const cell of screen.getAllByRole("columnheader")) {
			expect(cell.getAttribute("aria-sort")).toBeNull();
		}
	});

	it("a popstate alone reorders the rows and moves aria-sort", () => {
		openUnlike();
		expect(labelsShown()).toEqual(unlikeOrders.notionalCost);
		at("?projects=tokens.desc");
		popstate();
		expect(header("Tokens").getAttribute("aria-sort")).toBe("descending");
		expect(labelsShown()).toEqual(unlikeOrders.tokens);
		at("?projects=tokens.asc");
		popstate();
		expect(header("Tokens").getAttribute("aria-sort")).toBe("ascending");
		expect(labelsShown()).toEqual([...unlikeOrders.tokens].reverse());
		at("");
		popstate();
		expect(header("Tokens").getAttribute("aria-sort")).toBeNull();
		expect(labelsShown()).toEqual(unlikeOrders.notionalCost);
	});

	it.each([
		"?projects=bogus.desc",
		"?projects=tokens.up",
		"?projects=tokens",
		"?projects=",
	])(
		"%s opens in the default order, with no header sorted, and leaves the address alone",
		(search) => {
			at(`${search}&window=7d`);
			const entries = window.history.length;
			openUnlike();
			expect(labelsShown()).toEqual(unlikeOrders.notionalCost);
			for (const cell of screen.getAllByRole("columnheader")) {
				expect(cell.getAttribute("aria-sort")).toBeNull();
			}
			expect(window.location.search).toBe(`${search}&window=7d`);
			expect(window.history.length).toBe(entries);
		},
	);

	it("a section mounted afresh (as the dashboard is at every window pick) opens on the sort chosen", () => {
		const first = openUnlike();
		fireEvent.click(sortButton("Tokens"));
		first.unmount();
		openUnlike();
		expect(header("Tokens").getAttribute("aria-sort")).toBe("descending");
		expect(labelsShown()).toEqual(unlikeOrders.tokens);
	});
});
