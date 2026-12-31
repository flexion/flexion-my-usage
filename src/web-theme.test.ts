// The page's colours against WCAG AA (myusage-gow.26). axe's `color-contrast` rule can't run in
// jsdom (no layout), so the contrast is arithmetic on the tokens the stylesheet actually ships:
// index.css is read for its custom-property declarations (the data a theme is made of), not
// scanned for source text patterns.
// The page has one theme, dark (`color-scheme: dark`, no light override anywhere), so one set of
// pairs covers it. A second theme would add a second token set to run these same pairs over.
import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import {
	CHART_COLORS,
	ON_ACCENT,
	OTHER_COLOR,
	P90_COLOR,
	REFERENCE_COLOR,
	STACK_COLORS,
	THIS_PERIOD_COLOR,
} from "./web/lib/chartTheme.js";
import { contrastRatio, cssTokens } from "./web/lib/contrast.fixtures.js";

/** AA for normal-size text (WCAG 1.4.3). */
const AA_TEXT = 4.5;
/** AA for graphics and UI component boundaries (WCAG 1.4.11). */
const AA_GRAPHIC = 3;

// Read here, in the Node half, not under src/web/: that half type-checks against DOM types only,
// and vitest blanks a CSS import to an empty string.
const css = readFileSync(new URL("./web/index.css", import.meta.url), "utf8");
const tokens = cssTokens(css);
const token = (name: string) => tokens[name] as string;

/** Every surface text sits on: the page, a card, a raised control or tooltip. */
const SURFACES = ["--color-bg", "--color-surface", "--color-surface-2"];

/** Tokens used as the colour of text, wherever they appear on the page. */
const TEXT_TOKENS = [
	"--color-text",
	"--color-text-muted",
	"--color-text-subtle",
	"--color-accent-text",
	"--color-warning",
	"--color-success",
];

describe("text colours against every surface", () => {
	for (const text of TEXT_TOKENS) {
		for (const surface of SURFACES) {
			it(`${text} on ${surface} is at least ${AA_TEXT}:1`, () => {
				expect(
					contrastRatio(token(text), token(surface)),
				).toBeGreaterThanOrEqual(AA_TEXT);
			});
		}
	}

	it("the on-accent text colour (the selected toggle, the Download button) is at least 4.5:1 on the accent fill", () => {
		expect(
			contrastRatio(ON_ACCENT, token("--color-accent")),
		).toBeGreaterThanOrEqual(AA_TEXT);
	});
});

describe("chart text", () => {
	it("tick labels are at least 4.5:1 on a card", () => {
		for (const surface of ["--color-surface", "--color-surface-2"]) {
			expect(
				contrastRatio(CHART_COLORS.tickText, token(surface)),
			).toBeGreaterThanOrEqual(AA_TEXT);
		}
	});

	it("the selected-day and p90 mark labels are at least 4.5:1 on a card", () => {
		for (const color of [CHART_COLORS.selected, P90_COLOR]) {
			expect(
				contrastRatio(color, token("--color-surface")),
			).toBeGreaterThanOrEqual(AA_TEXT);
		}
	});

	it("the Distribution mean label is at least 4.5:1 on a card", () => {
		for (const surface of ["--color-surface", "--color-surface-2"]) {
			expect(
				contrastRatio(REFERENCE_COLOR, token(surface)),
			).toBeGreaterThanOrEqual(AA_TEXT);
		}
	});

	it("the p90 mark is the warning colour, so the one amber reads the same everywhere", () => {
		expect(P90_COLOR).toBe(token("--color-warning"));
	});
});

describe("graphics against the card", () => {
	it("the two average lines on the Daily chart are at least 3:1 on a card", () => {
		for (const color of [THIS_PERIOD_COLOR, REFERENCE_COLOR]) {
			for (const surface of ["--color-surface", "--color-surface-2"]) {
				expect(contrastRatio(color, token(surface))).toBeGreaterThanOrEqual(
					AA_GRAPHIC,
				);
			}
		}
	});

	it("every stack colour and the alert borders are at least 3:1", () => {
		for (const color of [
			...STACK_COLORS,
			OTHER_COLOR,
			CHART_COLORS.accent,
			token("--color-error"),
			token("--color-warning"),
		]) {
			expect(
				contrastRatio(color, token("--color-surface")),
			).toBeGreaterThanOrEqual(AA_GRAPHIC);
		}
	});

	it("the focus ring is at least 3:1 on every surface a focused control sits on", () => {
		for (const surface of SURFACES) {
			expect(
				contrastRatio(token("--color-accent-light"), token(surface)),
			).toBeGreaterThanOrEqual(AA_GRAPHIC);
		}
	});
});
