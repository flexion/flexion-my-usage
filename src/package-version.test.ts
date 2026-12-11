// Specifies parsePackageVersion with plain strings: the text of a package.json in, the version
// out, or a thrown error that names what is wrong. The real file read is src/index.ts's
// one-liner (a humble object); one test below reads this repo's own package.json to prove the
// parser agrees with the file that ships.
import { readFile } from "node:fs/promises";
import { describe, expect, it } from "vitest";
import { parsePackageVersion } from "./package-version.js";

describe("parsePackageVersion", () => {
	it("returns the version field", () => {
		expect(parsePackageVersion('{"name":"x","version":"0.1.0"}')).toBe("0.1.0");
	});

	it("returns a prerelease version as written", () => {
		expect(parsePackageVersion('{"version":"2.0.0-beta.3+build.7"}')).toBe(
			"2.0.0-beta.3+build.7",
		);
	});

	it("reads this repo's real package.json", async () => {
		const text = await readFile(
			new URL("../package.json", import.meta.url),
			"utf8",
		);
		const expected = (JSON.parse(text) as { version: string }).version;
		expect(parsePackageVersion(text)).toBe(expected);
		expect(expected).toMatch(/^\d+\.\d+\.\d+/);
	});

	it.each([
		["a missing version", '{"name":"x"}'],
		["a numeric version", '{"version":1}'],
		["an empty version", '{"version":""}'],
		["a null document", "null"],
		["an array document", "[]"],
	])("throws for %s", (_label, text) => {
		expect(() => parsePackageVersion(text)).toThrow(
			'package.json has no "version" string',
		);
	});

	it("throws the parser's own error for text that isn't JSON", () => {
		expect(() => parsePackageVersion("not json")).toThrow(SyntaxError);
	});
});
