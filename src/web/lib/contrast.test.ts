import { describe, expect, it } from "vitest";
import {
	contrastRatio,
	cssTokens,
	luminance,
	parseHex,
} from "./contrast.fixtures";

describe("parseHex", () => {
	it("reads six digits and three, in either case", () => {
		expect(parseHex("#7c3aed")).toEqual([124, 58, 237]);
		expect(parseHex("#FFF")).toEqual([255, 255, 255]);
		expect(parseHex("#0a0")).toEqual([0, 170, 0]);
	});

	it("rejects what isn't a hex colour", () => {
		for (const bad of ["red", "#12", "#12345", "7c3aed", "rgba(0,0,0,1)"]) {
			expect(() => parseHex(bad)).toThrow(`not a hex colour: ${bad}`);
		}
	});
});

describe("luminance", () => {
	it("is 0 for black and 1 for white", () => {
		expect(luminance([0, 0, 0])).toBe(0);
		expect(luminance([255, 255, 255])).toBeCloseTo(1, 10);
	});
});

describe("contrastRatio", () => {
	it("is 21 for black on white, either way round", () => {
		expect(contrastRatio("#000", "#fff")).toBeCloseTo(21, 5);
		expect(contrastRatio("#fff", "#000")).toBeCloseTo(21, 5);
	});

	it("is 1 for a colour on itself", () => {
		expect(contrastRatio("#64748b", "#64748b")).toBe(1);
	});

	it("matches a published figure: #767676 on white is 4.54", () => {
		expect(contrastRatio("#767676", "#ffffff")).toBeCloseTo(4.54, 2);
	});
});

describe("cssTokens", () => {
	it("reads a later redeclaration over an earlier one, across rules", () => {
		expect(
			cssTokens(":root { --a: #111; }\n.x { --a: #222; --b: #333; }"),
		).toEqual({
			"--a": "#222",
			"--b": "#333",
		});
	});

	it("reads every custom property declaration, trimmed, and nothing else", () => {
		expect(
			cssTokens(
				":root { color-scheme: dark; --a: #fff; --b:rgba(0, 0, 0, 0.5) ; }\nhtml { color: var(--a); }",
			),
		).toEqual({ "--a": "#fff", "--b": "rgba(0, 0, 0, 0.5)" });
	});
});
