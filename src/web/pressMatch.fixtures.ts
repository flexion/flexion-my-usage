// Test support: a keyboard press on a native button, for the model drawer's search matches.
import { fireEvent } from "@testing-library/react";
import { expect } from "vitest";

/**
 * A native button is activated by Enter on keydown and Space on keyup, which jsdom does not do
 * for us: do what a browser does unless the page cancelled the key (Space is cancelled by a
 * cancelled keydown as well as a cancelled keyup, in Chrome and Firefox). The element must be a real
 * button: a click is synthesised for anything, so a list of links or divs would pass otherwise.
 */
export function pressMatchKey(element: HTMLElement, key: "Enter" | " ") {
	expect(element).toBeInstanceOf(HTMLButtonElement);
	element.focus();
	const down = fireEvent.keyDown(element, { key });
	const up = fireEvent.keyUp(element, { key });
	if (key === "Enter" && down) fireEvent.click(element);
	if (key === " " && down && up) fireEvent.click(element);
}
