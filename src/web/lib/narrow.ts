// Where the page stops being laid out for a desktop window. Under this many pixels a drawer takes
// the whole screen and a wide table scrolls sideways within its card; from it up, nothing changes.

/** The screen width, in px, from which the desktop layout holds. */
export const NARROW_BELOW = 700;

/** Whether a screen this many px wide is narrow: 699 is, 700 is not. */
export function isNarrow(width: number): boolean {
	return width < NARROW_BELOW;
}
