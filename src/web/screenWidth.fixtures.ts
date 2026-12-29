import { act } from "@testing-library/react";
import { afterEach } from "vitest";

// jsdom has no layout, so the width the page asks about is window.innerWidth (1024 by default).
// A test sets it and sends the resize event a browser would.
const JSDOM_WIDTH = window.innerWidth;

/** Sets the screen's width and tells the page, as resizing the window does. */
export function setScreenWidth(width: number) {
	window.innerWidth = width;
	act(() => {
		window.dispatchEvent(new Event("resize"));
	});
}

/**
 * Puts the width back to jsdom's own after each test of the file that calls this, so one test's
 * screen is not the next's. Importing vitest here also marks this file test-only for the fixtures
 * guard (a `.tsx` test referencing it is not something that guard reads).
 */
export function restoreScreenWidthAfterEach() {
	afterEach(() => setScreenWidth(JSDOM_WIDTH));
}

/** A phone's width, under the narrow cutoff. */
export const PHONE = 375;
/** A desktop window's width, over it. */
export const DESKTOP = 1440;
