// @vitest-environment jsdom
// The press helper has to be able to fail: a button that cancels its key must not be clicked, or a
// component that blocks activation would still pass the keyboard tests built on it.
import { cleanup, render, screen } from "@testing-library/react";
import type { KeyboardEvent } from "react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { pressMatchKey } from "./pressMatch.fixtures.js";

afterEach(cleanup);

const cancel = (event: KeyboardEvent) => event.preventDefault();

function button(handlers: {
	onKeyDown?: (event: KeyboardEvent) => void;
	onKeyUp?: (event: KeyboardEvent) => void;
}) {
	const onClick = vi.fn();
	render(
		<button type="button" onClick={onClick} {...handlers}>
			Go
		</button>,
	);
	return { element: screen.getByRole("button", { name: "Go" }), onClick };
}

describe("pressMatchKey", () => {
	it.each(["Enter", " "] as const)("clicks a plain button on %j", (key) => {
		const { element, onClick } = button({});
		pressMatchKey(element, key);
		expect(onClick).toHaveBeenCalledTimes(1);
	});

	it("does not click on Enter when keydown is cancelled", () => {
		const { element, onClick } = button({ onKeyDown: cancel });
		pressMatchKey(element, "Enter");
		expect(onClick).not.toHaveBeenCalled();
	});

	it("does not click on Space when keydown is cancelled", () => {
		const { element, onClick } = button({ onKeyDown: cancel });
		pressMatchKey(element, " ");
		expect(onClick).not.toHaveBeenCalled();
	});

	it("does not click on Space when keyup is cancelled", () => {
		const { element, onClick } = button({ onKeyUp: cancel });
		pressMatchKey(element, " ");
		expect(onClick).not.toHaveBeenCalled();
	});

	it("refuses an element that is not a button", () => {
		render(<div data-testid="div" />);
		expect(() => pressMatchKey(screen.getByTestId("div"), "Enter")).toThrow();
	});
});
