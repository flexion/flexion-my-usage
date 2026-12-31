// @vitest-environment jsdom
// The day drawer, rendered for real in jsdom and driven with real DOM events: its content
// (models grouped with cost and tokens, then the day's individual responses, asked of a fake
// loader the test settles by hand), Escape to close, and focus going in on open and back to
// whatever opened it on close. The clock is pinned to New York (see below), so a time shown "in
// local time" is proven not to be UTC even on a UTC runner.
import {
	act,
	cleanup,
	fireEvent,
	render,
	screen,
	within,
} from "@testing-library/react";
import { useState } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { DayResponse, DayResponses } from "../../usage-day";
import type { DayBucket, ModelTotals } from "../../usage-payload";
import { expectNoAxeViolations } from "../a11y.fixtures.js";
import { modelKey, modelLabeler } from "../lib/modelStacks";
import { neverLoadDay } from "../loadDay.fixtures.js";
import { DayDetail } from "./DayDetail";

afterEach(cleanup);

// Pinned to a zone that is never UTC, so the list's local times are proven local on a UTC runner.
beforeEach(() => {
	vi.stubEnv("TZ", "America/New_York");
	// 1 July is summer time in New York: four hours behind UTC.
	expect(new Date(2026, 6, 1, 12).getTimezoneOffset()).toBe(240);
});
afterEach(() => {
	vi.unstubAllEnvs();
});

function totals(
	model: string,
	notionalCost: number,
	tokens: number,
	unpricedTokens = 0,
	responses = 1,
): ModelTotals {
	return {
		provider: "p",
		model,
		notionalCost,
		tokens,
		unpricedTokens,
		responses,
	};
}

function day(date: string, models: ModelTotals[]): DayBucket {
	return {
		day: date,
		byModel: Object.fromEntries(models.map((m) => [modelKey(m), m])),
		bySource: {},
		notionalCost: models.reduce((sum, m) => sum + m.notionalCost, 0),
		tokens: models.reduce((sum, m) => sum + m.tokens, 0),
		responses: 7,
		tokenBuckets: {
			input: 0,
			output: 0,
			reasoning: 0,
			cacheRead: 0,
			cacheWrite: 0,
		},
	};
}

const DAY = day("2026-09-01", [
	totals("small", 1, 1_500),
	totals("big", 4.5, 2_000_000),
	totals("free", 0, 300, 300),
]);

function Harness({
	bucket = DAY,
	onClose = () => {},
	loadResponses = neverLoadDay,
	previousDay = null,
	nextDay = null,
	onStep = () => {},
}: {
	bucket?: DayBucket;
	onClose?: () => void;
	loadResponses?: (day: string) => Promise<DayResponses>;
	previousDay?: string | null;
	nextDay?: string | null;
	onStep?: (day: string) => void;
}) {
	return (
		<DayDetail
			day={bucket}
			labelFor={modelLabeler([bucket])}
			loadResponses={loadResponses}
			onClose={onClose}
			previousDay={previousDay}
			nextDay={nextDay}
			onStep={onStep}
		/>
	);
}

function Opener() {
	const [open, setOpen] = useState(false);
	return (
		<>
			<button type="button" onClick={() => setOpen(true)}>
				Open
			</button>
			{open && <Harness onClose={() => setOpen(false)} />}
		</>
	);
}

describe("DayDetail", () => {
	it("is a labeled dialog headed by the day's totals", () => {
		render(<Harness />);
		const dialog = screen.getByRole("dialog", { name: "Usage on 2026-09-01" });
		expect(
			within(dialog).getByRole("heading", { level: 3 }).textContent,
		).toContain("$5.50, 2.00M tokens, 7 responses");
	});

	it("lists the models by cost, each with its cost and tokens, and flags unpriced tokens", () => {
		render(<Harness />);
		const list = screen.getByRole("list", { name: "Models" });
		expect(
			within(list)
				.getAllByRole("listitem")
				.map((li) => li.textContent),
		).toEqual([
			"big2.00M tokens$4.50",
			"small1.5k tokens$1.00",
			"free300 tokens (300 unpriced)$0.00",
		]);
	});

	it("breaks an exact cost and tokens tie by responses, before the model key", () => {
		render(
			<Harness
				bucket={day("2026-09-02", [
					totals("a-model", 1, 100, 0, 1),
					totals("z-model", 1, 100, 0, 5),
				])}
			/>,
		);
		expect(
			within(screen.getByRole("list", { name: "Models" }))
				.getAllByRole("listitem")
				.map((li) => li.textContent),
		).toEqual(["z-model100 tokens$1.00", "a-model100 tokens$1.00"]);
	});

	it("says so when the day has no usage", () => {
		render(<Harness bucket={day("2026-09-03", [])} />);
		expect(screen.getByText("No usage on this day.")).toBeTruthy();
		expect(screen.queryByRole("list", { name: "Models" })).toBeNull();
	});

	it("moves focus to its Close button on open", () => {
		render(<Harness />);
		expect(document.activeElement).toBe(
			screen.getByRole("button", { name: "Close" }),
		);
	});

	it("Previous day and Next day ask to step to the day each names, and nothing else", () => {
		const onStep = vi.fn();
		render(
			<Harness previousDay="2026-08-31" nextDay="2026-09-02" onStep={onStep} />,
		);
		fireEvent.click(screen.getByRole("button", { name: "Previous day" }));
		expect(onStep).toHaveBeenLastCalledWith("2026-08-31");
		fireEvent.click(screen.getByRole("button", { name: "Next day" }));
		expect(onStep).toHaveBeenLastCalledWith("2026-09-02");
		expect(onStep).toHaveBeenCalledTimes(2);
	});

	it("Previous day and Next day sit beside Close, ahead of it, in the drawer's actions", () => {
		render(<Harness />);
		const close = screen.getByRole("button", { name: "Close" });
		for (const name of ["Previous day", "Next day"]) {
			const step = screen.getByRole("button", { name });
			expect(step.parentElement).toBe(close.parentElement);
			expect(
				step.compareDocumentPosition(close) & Node.DOCUMENT_POSITION_FOLLOWING,
			).toBeTruthy();
		}
	});

	it("a step with no day to go to is aria-disabled, keeps focus and asks for nothing", () => {
		const onStep = vi.fn();
		render(<Harness onStep={onStep} />);
		for (const name of ["Previous day", "Next day"]) {
			const button = screen.getByRole("button", { name });
			expect(button.getAttribute("aria-disabled")).toBe("true");
			button.focus();
			fireEvent.click(button);
			expect(document.activeElement).toBe(button);
		}
		expect(onStep).not.toHaveBeenCalled();
	});

	it("the Close button calls onClose", () => {
		const onClose = vi.fn();
		render(<Harness onClose={onClose} />);
		fireEvent.click(screen.getByRole("button", { name: "Close" }));
		expect(onClose).toHaveBeenCalledTimes(1);
	});

	it("Escape calls onClose; other keys do not", () => {
		const onClose = vi.fn();
		render(<Harness onClose={onClose} />);
		fireEvent.keyDown(document, { key: "Enter" });
		expect(onClose).not.toHaveBeenCalled();
		fireEvent.keyDown(document, { key: "Escape" });
		expect(onClose).toHaveBeenCalledTimes(1);
	});

	it("stops listening for Escape once it is gone", () => {
		const onClose = vi.fn();
		const { unmount } = render(<Harness onClose={onClose} />);
		unmount();
		fireEvent.keyDown(document, { key: "Escape" });
		expect(onClose).not.toHaveBeenCalled();
	});

	it("returns focus to the element that had it when the drawer opened", () => {
		render(<Opener />);
		const opener = screen.getByRole("button", { name: "Open" });
		opener.focus();
		fireEvent.click(opener);
		expect(document.activeElement).toBe(
			screen.getByRole("button", { name: "Close" }),
		);
		fireEvent.keyDown(document, { key: "Escape" });
		expect(screen.queryByRole("dialog")).toBeNull();
		expect(document.activeElement).toBe(opener);
	});

	it("falls back to the given element when nothing focusable opened it", () => {
		const target = document.createElement("input");
		document.body.append(target);
		const { unmount } = render(
			<DayDetail
				previousDay={null}
				nextDay={null}
				onStep={() => {}}
				day={DAY}
				labelFor={modelLabeler([DAY])}
				onClose={() => {}}
				loadResponses={neverLoadDay}
				fallbackFocus={{ current: target }}
			/>,
		);
		unmount();
		expect(document.activeElement).toBe(target);
		target.remove();
	});

	it("returns focus to the opener, not the fallback, when both are there", () => {
		const fallback = document.createElement("input");
		document.body.append(fallback);
		const opener = document.createElement("button");
		document.body.append(opener);
		opener.focus();
		const { unmount } = render(
			<DayDetail
				previousDay={null}
				nextDay={null}
				onStep={() => {}}
				day={DAY}
				labelFor={modelLabeler([DAY])}
				onClose={() => {}}
				loadResponses={neverLoadDay}
				fallbackFocus={{ current: fallback }}
			/>,
		);
		expect(document.activeElement).toBe(
			screen.getByRole("button", { name: "Close" }),
		);
		unmount();
		expect(document.activeElement).toBe(opener);
		opener.remove();
		fallback.remove();
	});

	it("sends focus to the fallback when the opener has left the document", () => {
		const fallback = document.createElement("input");
		document.body.append(fallback);
		const gone = document.createElement("button");
		document.body.append(gone);
		gone.focus();
		const { unmount } = render(
			<DayDetail
				previousDay={null}
				nextDay={null}
				onStep={() => {}}
				day={DAY}
				labelFor={modelLabeler([DAY])}
				onClose={() => {}}
				loadResponses={neverLoadDay}
				fallbackFocus={{ current: fallback }}
			/>,
		);
		gone.remove();
		unmount();
		expect(document.activeElement).toBe(fallback);
		fallback.remove();
	});

	it("leaves focus on the fallback when that is what had focus on open", () => {
		const input = document.createElement("input");
		document.body.append(input);
		input.focus();
		const { unmount } = render(
			<DayDetail
				previousDay={null}
				nextDay={null}
				onStep={() => {}}
				day={DAY}
				labelFor={modelLabeler([DAY])}
				onClose={() => {}}
				loadResponses={neverLoadDay}
				fallbackFocus={{ current: input }}
				keepFocusOnFallback
			/>,
		);
		expect(document.activeElement).toBe(input);
		unmount();
		expect(document.activeElement).toBe(input);
		input.remove();
	});

	it("does not pull focus back to the opener when another control has it at close", () => {
		const opener = document.createElement("button");
		const other = document.createElement("button");
		document.body.append(opener, other);
		opener.focus();
		const { unmount } = render(<Harness />);
		other.focus();
		unmount();
		expect(document.activeElement).toBe(other);
		opener.remove();
		other.remove();
	});

	it("does not pull focus to the fallback when another control has it at close", () => {
		const fallback = document.createElement("input");
		const other = document.createElement("button");
		document.body.append(fallback, other);
		const { unmount } = render(
			<DayDetail
				previousDay={null}
				nextDay={null}
				onStep={() => {}}
				day={DAY}
				labelFor={modelLabeler([DAY])}
				onClose={() => {}}
				loadResponses={neverLoadDay}
				fallbackFocus={{ current: fallback }}
			/>,
		);
		other.focus();
		unmount();
		expect(document.activeElement).toBe(other);
		fallback.remove();
		other.remove();
	});

	it("reserves its width as page padding while open and restores the old padding on close", () => {
		document.body.style.paddingRight = "3px";
		const { unmount } = render(<Harness />);
		expect(document.body.style.paddingRight).not.toBe("3px");
		expect(document.body.style.paddingRight).not.toBe("");
		unmount();
		expect(document.body.style.paddingRight).toBe("3px");
		document.body.style.paddingRight = "";
	});
});

// The day's individual responses (myusage-gow.32), listed under the totals once the server answers.
// A model the day's totals do not name (the tests below make several up) is labelled by its key,
// "p/model", as everywhere on the page.
function response(extra: Partial<DayResponse> = {}): DayResponse {
	return {
		time: new Date(2026, 8, 1, 10, 0, 0).toISOString(),
		source: "claude",
		provider: "p",
		model: "small",
		input: 100,
		cacheRead: 200,
		cacheWrite: 300,
		output: 400,
		reasoning: 0,
		cost: 0.25,
		tools: 0,
		stopReason: null,
		responseMs: 2_500,
		...extra,
	};
}

function answerFor(
	responses: DayResponse[],
	date = "2026-09-01",
	total = responses.length,
): DayResponses {
	return { day: date, total, responses };
}

/** A promise a test settles by hand. */
function deferred<T>() {
	let resolve: (value: T) => void = () => {};
	let reject: (reason: unknown) => void = () => {};
	const promise = new Promise<T>((res, rej) => {
		resolve = res;
		reject = rej;
	});
	return { promise, resolve, reject };
}

/** Each body row's cells as text, in order. */
function rows(): string[][] {
	const table = screen.getByRole("table");
	return within(table)
		.getAllByRole("row")
		.slice(1)
		.map((row) =>
			within(row)
				.getAllByRole("cell")
				.map((cell) => cell.textContent ?? ""),
		);
}

describe("DayDetail: the day's responses", () => {
	it("says it is loading the list while the totals are already there", () => {
		render(<Harness />);
		expect(screen.getByRole("status").textContent).toBe(
			"Loading this day's responses...",
		);
		expect(screen.queryByRole("table")).toBeNull();
		expect(screen.getByRole("list", { name: "Models" })).toBeTruthy();
		expect(screen.getByRole("heading", { level: 3 }).textContent).toContain(
			"$5.50",
		);
	});

	it("asks for the day it shows, once", async () => {
		const load = vi.fn(async () => answerFor([]));
		render(<Harness loadResponses={load} />);
		await screen.findByText("No responses on this day.");
		expect(load).toHaveBeenCalledTimes(1);
		expect(load).toHaveBeenCalledWith("2026-09-01");
		expect(screen.queryByRole("table")).toBeNull();
	});

	it("lists the responses in the order given, with formatted figures", async () => {
		const later = new Date(2026, 8, 1, 14, 3, 9);
		const earlier = new Date(2026, 8, 1, 9, 5, 0);
		render(
			<Harness
				loadResponses={async () =>
					answerFor([
						response({
							time: later.toISOString(),
							source: "opencode",
							model: "big",
							input: 1_500,
							cacheRead: 2_000_000,
							cacheWrite: 12,
							output: 700,
							reasoning: 300,
							cost: 4.5,
							tools: null,
							stopReason: null,
							responseMs: 90_000,
						}),
						response({
							time: earlier.toISOString(),
							source: "codex",
							model: "free",
							cost: null,
							tools: 3,
							stopReason: "end_turn",
							responseMs: null,
						}),
						response({
							cost: 0.004,
							tools: 0,
							stopReason: "max_tokens",
							responseMs: 850,
						}),
						response({
							time: new Date(2026, 8, 1, 8, 0, 0).toISOString(),
							stopReason: "tool_use",
						}),
					])
				}
			/>,
		);
		await screen.findByRole("table", { name: "Responses on 2026-09-01" });
		expect(rows()).toEqual([
			[
				"14:03:09",
				"opencode",
				"big",
				"1.5k",
				"2.00M",
				"12",
				"1.0k",
				"$4.50",
				"-",
				"-",
				"1 min 30 s",
			],
			[
				"09:05:00",
				"Codex",
				"free",
				"100",
				"200",
				"300",
				"400",
				"no rate",
				"3",
				"end_turn",
				"-",
			],
			[
				"10:00:00",
				"Claude Code",
				"small",
				"100",
				"200",
				"300",
				"400",
				"$0.0040",
				"0",
				"max_tokens (cut off)",
				"850 ms",
			],
			[
				"08:00:00",
				"Claude Code",
				"small",
				"100",
				"200",
				"300",
				"400",
				"$0.25",
				"0",
				"tool_use",
				"2.5 s",
			],
		]);
		expect(
			within(screen.getByRole("table"))
				.getAllByRole("columnheader")
				.map((h) => h.textContent),
		).toEqual([
			"Time",
			"Source",
			"Model",
			"Input",
			"Cache read",
			"Cache write",
			"Output",
			"Cost",
			"Tools",
			"Stop",
			"Response time",
		]);
		expect(screen.queryByText(/Showing the newest/)).toBeNull();
	});

	it("marks a response cut off at max_tokens by weight as well as colour, and no other", async () => {
		render(
			<Harness
				loadResponses={async () =>
					answerFor([
						response({ stopReason: "max_tokens" }),
						response({
							time: new Date(2026, 8, 1, 9, 0, 0).toISOString(),
							stopReason: "end_turn",
						}),
					])
				}
			/>,
		);
		const cut = await screen.findByText("max_tokens (cut off)");
		expect(cut.style.fontWeight).toBe("700");
		expect(cut.style.color).toBe("var(--color-warning)");
		const plain = screen.getByText("end_turn");
		expect(plain.style.fontWeight).toBe("");
		expect(plain.style.color).toBe("");
	});

	it("says it shows the newest 500 of N when the day holds more", async () => {
		const listed = Array.from({ length: 500 }, (_, n) =>
			response({ time: new Date(2026, 8, 1, 10, 0, 0, n).toISOString() }),
		);
		render(
			<Harness
				loadResponses={async () => answerFor(listed, "2026-09-01", 1_234)}
			/>,
		);
		// Plain queries: role queries over 500 rows of ten cells are slow under a busy runner.
		expect(
			await screen.findByText("Showing the newest 500 of 1,234 responses"),
		).toBeTruthy();
		expect(document.querySelectorAll("tbody tr")).toHaveLength(500);
	});

	it("says the list failed inside the drawer, and the totals stay", async () => {
		render(<Harness loadResponses={() => Promise.reject(new Error("down"))} />);
		const alert = await screen.findByRole("alert");
		expect(alert.textContent).toBe(
			"Couldn't load this day's responses. The totals above are unaffected.",
		);
		expect(
			screen.getByRole("dialog", { name: "Usage on 2026-09-01" }),
		).toBeTruthy();
		expect(
			within(screen.getByRole("list", { name: "Models" })).getAllByRole(
				"listitem",
			),
		).toHaveLength(3);
		expect(screen.queryByRole("table")).toBeNull();
		expect(screen.queryByRole("status")).toBeNull();
	});

	it("asks for another day when another is opened, and never shows the earlier day's rows, even when its answer comes late", async () => {
		const first = deferred<DayResponses>();
		const second = deferred<DayResponses>();
		const load = vi.fn((date: string) =>
			date === "2026-09-01" ? first.promise : second.promise,
		);
		// The same totals under another date: only the day itself can make the list ask again.
		const other = { ...DAY, day: "2026-09-02" };
		const { rerender } = render(<Harness loadResponses={load} />);
		expect(load).toHaveBeenLastCalledWith("2026-09-01");
		rerender(<Harness bucket={other} loadResponses={load} />);
		expect(load).toHaveBeenLastCalledWith("2026-09-02");
		expect(load).toHaveBeenCalledTimes(2);
		// The earlier day's answer arrives while the new day's is still on its way.
		await act(async () => {
			first.resolve(answerFor([response({ model: "first-day-only" })]));
		});
		expect(screen.queryByText("p/first-day-only")).toBeNull();
		expect(screen.queryByRole("table")).toBeNull();
		expect(screen.getByRole("status")).toBeTruthy();
		await act(async () => {
			second.resolve(
				answerFor([response({ model: "second-day-only" })], "2026-09-02"),
			);
		});
		expect(rows().map((cells) => cells[2])).toEqual(["p/second-day-only"]);
		expect(screen.queryByText("p/first-day-only")).toBeNull();
	});

	it("never shows the earlier day's rows while the next day loads, once they were on show", async () => {
		const second = deferred<DayResponses>();
		const load = vi.fn((date: string) =>
			date === "2026-09-01"
				? Promise.resolve(answerFor([response({ model: "first-day-only" })]))
				: second.promise,
		);
		const { rerender } = render(<Harness loadResponses={load} />);
		await screen.findByText("p/first-day-only");
		rerender(
			<Harness
				bucket={day("2026-09-02", [totals("small", 1, 10)])}
				loadResponses={load}
			/>,
		);
		expect(screen.queryByText("p/first-day-only")).toBeNull();
		expect(screen.getByRole("status")).toBeTruthy();
		second.resolve(answerFor([], "2026-09-02"));
		await screen.findByText("No responses on this day.");
	});

	it("drops an earlier day's failure that arrives after another day was opened", async () => {
		const first = deferred<DayResponses>();
		const load = (date: string) =>
			date === "2026-09-01"
				? first.promise
				: Promise.resolve(answerFor([response({ model: "kept" })], date));
		const { rerender } = render(<Harness loadResponses={load} />);
		rerender(
			<Harness
				bucket={day("2026-09-02", [totals("small", 1, 10)])}
				loadResponses={load}
			/>,
		);
		await screen.findByText("p/kept");
		await act(async () => {
			first.reject(new Error("late"));
		});
		expect(screen.queryByRole("alert")).toBeNull();
		expect(screen.getByText("p/kept")).toBeTruthy();
	});

	it("asks again when the day's totals move (a refresh found responses), keeping the rows meanwhile", async () => {
		const again = deferred<DayResponses>();
		const load = vi
			.fn<(date: string) => Promise<DayResponses>>()
			.mockResolvedValueOnce(answerFor([response({ model: "before" })]))
			.mockReturnValueOnce(again.promise);
		const { rerender } = render(<Harness loadResponses={load} />);
		await screen.findByText("p/before");
		// The same day, with another response in it.
		rerender(
			<Harness
				bucket={{ ...DAY, responses: DAY.responses + 1 }}
				loadResponses={load}
			/>,
		);
		expect(load).toHaveBeenCalledTimes(2);
		expect(screen.getByText("p/before")).toBeTruthy();
		await act(async () => {
			again.resolve(answerFor([response({ model: "after" })]));
		});
		expect(screen.queryByText("p/before")).toBeNull();
		expect(screen.getByText("p/after")).toBeTruthy();
	});

	it("asks again when only the day's cost moves", async () => {
		const load = vi.fn(async () => answerFor([]));
		const { rerender } = render(<Harness loadResponses={load} />);
		await screen.findByText("No responses on this day.");
		rerender(
			<Harness
				bucket={{ ...DAY, notionalCost: DAY.notionalCost + 0.01 }}
				loadResponses={load}
			/>,
		);
		expect(load).toHaveBeenCalledTimes(2);
	});

	it("asks again when it is given another loader for the same day", async () => {
		const load = vi.fn(async () => answerFor([]));
		const { rerender } = render(<Harness loadResponses={load} />);
		await screen.findByText("No responses on this day.");
		const another = vi.fn(async () => answerFor([]));
		rerender(<Harness loadResponses={another} />);
		expect(load).toHaveBeenCalledTimes(1);
		expect(another).toHaveBeenCalledTimes(1);
		expect(another).toHaveBeenLastCalledWith("2026-09-01");
	});

	it("asks again when only the day's tokens move", async () => {
		const load = vi.fn(async () => answerFor([]));
		const { rerender } = render(<Harness loadResponses={load} />);
		await screen.findByText("No responses on this day.");
		rerender(
			<Harness
				bucket={{ ...DAY, tokens: DAY.tokens + 1 }}
				loadResponses={load}
			/>,
		);
		expect(load).toHaveBeenCalledTimes(2);
	});

	it("keeps the later day's rows when the earlier day's answer arrives after it", async () => {
		const first = deferred<DayResponses>();
		const second = deferred<DayResponses>();
		const load = (date: string) =>
			date === "2026-09-01" ? first.promise : second.promise;
		const { rerender } = render(<Harness loadResponses={load} />);
		rerender(
			<Harness
				bucket={day("2026-09-02", [totals("small", 1, 10)])}
				loadResponses={load}
			/>,
		);
		await act(async () => {
			second.resolve(
				answerFor([response({ model: "second-day-only" })], "2026-09-02"),
			);
		});
		expect(screen.getByText("p/second-day-only")).toBeTruthy();
		await act(async () => {
			first.resolve(answerFor([response({ model: "first-day-only" })]));
		});
		expect(rows().map((cells) => cells[2])).toEqual(["p/second-day-only"]);
		expect(screen.queryByText("p/first-day-only")).toBeNull();
	});

	it("does not ask again for a re-render that changes nothing", async () => {
		const load = vi.fn(async () => answerFor([]));
		const { rerender } = render(<Harness loadResponses={load} />);
		await screen.findByText("No responses on this day.");
		rerender(<Harness loadResponses={load} />);
		expect(load).toHaveBeenCalledTimes(1);
	});

	// The test that fails if the list is faked: three responses with their own times and token
	// counts, under totals of two models. A list built from the per-model totals would show two
	// rows, with no times and sums for tokens, and not these three. (That the costs add up to the
	// day's total is for the server's own test, where both sides are computed by production code.)
	it("shows exactly the day's three responses, newest first", async () => {
		const bucket = day("2026-09-01", [
			totals("alpha", 1.75, 1_500),
			totals("beta", 3.25, 4_100),
		]);
		const answer = answerFor([
			response({
				time: new Date(2026, 8, 1, 16, 45, 7).toISOString(),
				model: "beta",
				input: 11,
				cacheRead: 22,
				cacheWrite: 33,
				output: 44,
				cost: 3.25,
			}),
			response({
				time: new Date(2026, 8, 1, 12, 30, 1).toISOString(),
				model: "alpha",
				input: 55,
				cacheRead: 66,
				cacheWrite: 77,
				output: 88,
				cost: 1.5,
			}),
			response({
				time: new Date(2026, 8, 1, 8, 15, 59).toISOString(),
				model: "alpha",
				input: 99,
				cacheRead: 111,
				cacheWrite: 222,
				output: 333,
				cost: 0.25,
			}),
		]);
		render(<Harness bucket={bucket} loadResponses={async () => answer} />);
		await screen.findByRole("table");
		const shown = rows();
		expect(
			shown.map((cells) => cells.slice(0, 2).concat(cells.slice(3, 7))),
		).toEqual([
			["16:45:07", "Claude Code", "11", "22", "33", "44"],
			["12:30:01", "Claude Code", "55", "66", "77", "88"],
			["08:15:59", "Claude Code", "99", "111", "222", "333"],
		]);
		expect(shown.map((cells) => cells[2])).toEqual(["beta", "alpha", "alpha"]);
	});

	it("is labelled, and axe finds nothing wrong with the list on show", async () => {
		render(
			<Harness
				loadResponses={async () =>
					answerFor([
						response({
							cost: null,
							tools: null,
							stopReason: "max_tokens",
							responseMs: null,
						}),
						response({ time: new Date(2026, 8, 1, 9, 0, 0).toISOString() }),
					])
				}
			/>,
		);
		const table = await screen.findByRole("table", {
			name: "Responses on 2026-09-01",
		});
		await expectNoAxeViolations(
			screen.getByRole("dialog", { name: "Usage on 2026-09-01" }),
		);
		expect(table.getAttribute("aria-label")).toBe("Responses on 2026-09-01");
	});

	it("puts the table in a scrollable region a keyboard can focus", async () => {
		render(<Harness loadResponses={async () => answerFor([response()])} />);
		const table = await screen.findByRole("table", {
			name: "Responses on 2026-09-01",
		});
		const region = screen.getByRole("region", {
			name: "Responses on 2026-09-01, scrollable",
		});
		expect(region.contains(table)).toBe(true);
		expect(region.tabIndex).toBe(0);
		region.focus();
		expect(document.activeElement).toBe(region);
	});
});
