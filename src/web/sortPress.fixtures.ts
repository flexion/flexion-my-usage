// Test support for the sortable tables (myusage-gow.54): pressing a header the way a browser does.
import { fireEvent } from "@testing-library/react";
import { expect } from "vitest";

/**
 * Press a native button with a key. A browser activates a button on Enter at keydown and on Space
 * at keyup, which jsdom does not do for us: do what a browser does unless the page cancelled the
 * key, and say which key it was.
 */
export function pressKey(element: HTMLElement, key: "Enter" | " "): void {
	expect(element.tagName).toBe("BUTTON");
	element.focus();
	const down = fireEvent.keyDown(element, { key });
	const up = fireEvent.keyUp(element, { key });
	if (key === "Enter" && down) fireEvent.click(element);
	if (key === " " && up) fireEvent.click(element);
}
