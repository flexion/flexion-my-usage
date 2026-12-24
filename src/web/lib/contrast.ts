// WCAG 2.x contrast arithmetic, for checking the page's colour tokens against AA without a
// browser: axe's own `color-contrast` rule needs real layout, which jsdom doesn't have. Plain data
// in, plain data out. The page has one theme (dark, see index.css), so this is checked once.

/** AA for normal-size text (WCAG 1.4.3). */
export const AA_TEXT = 4.5;

/** AA for graphics and UI component boundaries (WCAG 1.4.11). */
export const AA_GRAPHIC = 3;

export type Rgb = [number, number, number];

/** `#rgb` or `#rrggbb` as 0-255 channels; throws on anything else, so a typo can't pass as black. */
export function parseHex(hex: string): Rgb {
	const digits = /^#([0-9a-f]{3}|[0-9a-f]{6})$/i.exec(hex)?.[1];
	if (digits === undefined) throw new Error(`not a hex colour: ${hex}`);
	const full =
		digits.length === 3 ? [...digits].map((c) => c + c).join("") : digits;
	return [0, 2, 4].map((at) =>
		Number.parseInt(full.slice(at, at + 2), 16),
	) as Rgb;
}

/** Relative luminance, per WCAG's definition. */
export function luminance([r, g, b]: Rgb): number {
	const linear = (channel: number) => {
		const c = channel / 255;
		return c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
	};
	return 0.2126 * linear(r) + 0.7152 * linear(g) + 0.0722 * linear(b);
}

/** The contrast ratio between two hex colours, 1 (identical) to 21 (black on white). */
export function contrastRatio(foreground: string, background: string): number {
	const a = luminance(parseHex(foreground));
	const b = luminance(parseHex(background));
	return (Math.max(a, b) + 0.05) / (Math.min(a, b) + 0.05);
}

/** The `--name: value;` declarations of the first rule that has any, as name -> value. */
export function cssTokens(css: string): Record<string, string> {
	const tokens: Record<string, string> = {};
	for (const [, name, value] of css.matchAll(/(--[\w-]+)\s*:\s*([^;]+);/g)) {
		tokens[name as string] = (value as string).trim();
	}
	return tokens;
}
