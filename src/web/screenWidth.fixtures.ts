import { act } from "@testing-library/react";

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

/** Puts the width back to jsdom's own; a file's afterEach, so one test's screen is not the next's. */
export function restoreScreenWidth() {
	setScreenWidth(JSDOM_WIDTH);
}

/** A phone's width, under the narrow cutoff. */
export const PHONE = 375;
/** A desktop window's width, over it. */
export const DESKTOP = 1440;
