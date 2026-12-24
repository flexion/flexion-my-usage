import { describe, expect, it } from "vitest";
import {
	onlySource,
	SOURCE_PARAM,
	sortSources,
	sourceFromSearch,
	sourceLabel,
	sourceSearch,
	sourcesIn,
} from "./usage-source.js";

describe("sortSources", () => {
	it("orders the known sources opencode, Claude Code, Codex, whatever order they arrive in", () => {
		expect(sortSources(["codex", "opencode", "claude"])).toEqual([
			"opencode",
			"claude",
			"codex",
		]);
	});

	it("puts a source this page has no name for after the known ones, alphabetically", () => {
		expect(sortSources(["zed", "codex", "amp", "opencode"])).toEqual([
			"opencode",
			"codex",
			"amp",
			"zed",
		]);
	});

	it("does not reorder the list it was given", () => {
		const names = ["codex", "opencode"];
		sortSources(names);
		expect(names).toEqual(["codex", "opencode"]);
	});

	it("an empty list is empty", () => {
		expect(sortSources([])).toEqual([]);
	});
});

describe("sourceLabel", () => {
	it("names the three sources as people say them", () => {
		expect(sourceLabel("opencode")).toBe("opencode");
		expect(sourceLabel("claude")).toBe("Claude Code");
		expect(sourceLabel("codex")).toBe("Codex");
	});

	it("shows an unnamed source as it is", () => {
		expect(sourceLabel("amp")).toBe("amp");
	});

	it("does not mistake an object property for a name", () => {
		expect(sourceLabel("constructor")).toBe("constructor");
		expect(sourceLabel("__proto__")).toBe("__proto__");
	});
});

describe("sourceFromSearch", () => {
	it("reads the source parameter", () => {
		expect(SOURCE_PARAM).toBe("source");
		expect(sourceFromSearch("?source=claude")).toBe("claude");
		expect(sourceFromSearch("?window=7d&source=codex")).toBe("codex");
	});

	it.each([[""], ["?window=7d"], ["?source="], ["?source=%20%20"]])(
		"%j names no source: all of them",
		(search) => {
			expect(sourceFromSearch(search)).toBeNull();
		},
	);

	it("takes the first when the parameter is repeated", () => {
		expect(sourceFromSearch("?source=claude&source=codex")).toBe("claude");
	});

	it("refuses a value too long to be a source name", () => {
		expect(sourceFromSearch(`?source=${"x".repeat(65)}`)).toBeNull();
		expect(sourceFromSearch(`?source=${"x".repeat(64)}`)).toBe("x".repeat(64));
	});
});

describe("sourceSearch", () => {
	it("sets the source and keeps the other parameters", () => {
		expect(sourceSearch("?window=7d", "claude")).toBe(
			"?window=7d&source=claude",
		);
		expect(sourceSearch("", "codex")).toBe("?source=codex");
	});

	it("replaces a source already there", () => {
		expect(sourceSearch("?source=claude&window=7d", "codex")).toBe(
			"?source=codex&window=7d",
		);
	});

	it("all sources drops the parameter, so the bare address stays bare", () => {
		expect(sourceSearch("?source=claude", null)).toBe("");
		expect(sourceSearch("?window=7d&source=claude", null)).toBe("?window=7d");
	});

	it("escapes what it writes", () => {
		expect(sourceSearch("", "a&b")).toBe("?source=a%26b");
	});
});

describe("sourcesIn", () => {
	it("lists each source once, in the page's order", () => {
		expect(
			sourcesIn([
				{ source: "codex" },
				{ source: "opencode" },
				{ source: "codex" },
				{ source: "claude" },
			]),
		).toEqual(["opencode", "claude", "codex"]);
	});

	it("is empty for no rows", () => {
		expect(sourcesIn([])).toEqual([]);
	});
});

describe("onlySource", () => {
	const rows = [
		{ source: "opencode", n: 1 },
		{ source: "claude", n: 2 },
		{ source: "claude", n: 3 },
	];
	const known = ["opencode", "claude"];

	it("keeps one source's rows", () => {
		expect(onlySource(rows, known, "claude")).toEqual([rows[1], rows[2]]);
	});

	it("all sources (null) keeps every row", () => {
		expect(onlySource(rows, known, null)).toBe(rows);
	});

	it("a source that isn't present is all of them, not an empty page", () => {
		expect(onlySource(rows, known, "codex")).toBe(rows);
	});
});
