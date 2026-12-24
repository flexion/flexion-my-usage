// @vitest-environment jsdom
// The day drawer, rendered for real in jsdom and driven with real DOM events: its content
// (models grouped with cost and tokens), Escape to close, and focus going in on open and back to
// whatever opened it on close.
import {
	cleanup,
	fireEvent,
	render,
	screen,
	within,
} from "@testing-library/react";
import { useState } from "react";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { DayBucket, ModelTotals } from "../../usage-payload";
import { modelKey, modelLabeler } from "../lib/modelStacks";
import { DayDetail } from "./DayDetail";

afterEach(cleanup);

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
}: {
	bucket?: DayBucket;
	onClose?: () => void;
}) {
	return (
		<DayDetail
			day={bucket}
			labelFor={modelLabeler([bucket])}
			onClose={onClose}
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
				day={DAY}
				labelFor={modelLabeler([DAY])}
				onClose={() => {}}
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
				day={DAY}
				labelFor={modelLabeler([DAY])}
				onClose={() => {}}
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
				day={DAY}
				labelFor={modelLabeler([DAY])}
				onClose={() => {}}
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
				day={DAY}
				labelFor={modelLabeler([DAY])}
				onClose={() => {}}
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
				day={DAY}
				labelFor={modelLabeler([DAY])}
				onClose={() => {}}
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
