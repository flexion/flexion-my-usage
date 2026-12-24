import { describe, expect, it } from "vitest";
import { combineSources } from "./combine.js";
import type { NormalizedUsageRow, SourceHandle, UsageSource } from "./types.js";

function row(source: string, messageId: string): NormalizedUsageRow {
	return {
		source,
		provider: "p",
		model: "m",
		timestamp: new Date("2026-01-01T00:00:00Z"),
		sessionId: "s",
		messageId,
		tokens: { input: 1, output: 1, reasoning: 0, cacheRead: 0, cacheWrite: 0 },
	};
}

// A source that finds `paths` and answers every read with one row naming the path it was asked for.
function fakeSource(name: string, paths: string[]): UsageSource {
	return {
		name,
		discover: async () => paths.map((path) => ({ source: name, path })),
		read: async (handle) => [row(name, handle.path)],
	};
}

describe("combineSources", () => {
	it("discovers every source's handles, in source order", async () => {
		const combined = combineSources([
			fakeSource("one", ["/a", "/b"]),
			fakeSource("two", ["/c"]),
			fakeSource("three", []),
		]);

		expect(await combined.discover()).toEqual([
			{ source: "one", path: "/a" },
			{ source: "one", path: "/b" },
			{ source: "two", path: "/c" },
		]);
	});

	it("reads a handle with the source that discovered it", async () => {
		const combined = combineSources([
			fakeSource("one", []),
			fakeSource("two", []),
		]);

		expect(await combined.read({ source: "two", path: "/x" })).toEqual([
			row("two", "/x"),
		]);
	});

	it("passes the caller's read options on to the source that reads", async () => {
		const warn = () => {};
		let given: unknown;
		const combined = combineSources([
			{
				...fakeSource("one", []),
				read: async (_handle, options) => {
					given = options;
					return [];
				},
			},
		]);

		await combined.read({ source: "one", path: "/x" }, { warn });

		expect(given).toEqual({ warn });
	});

	it("rejects a handle no source owns", async () => {
		const combined = combineSources([fakeSource("one", [])]);
		const stray: SourceHandle = { source: "nope", path: "/x" };

		await expect(combined.read(stray)).rejects.toThrow(
			'no usage source named "nope"',
		);
	});

	it("fails discovery when any source's discovery fails", async () => {
		const broken: UsageSource = {
			name: "broken",
			discover: async () => {
				throw new Error("boom");
			},
			read: async () => [],
		};

		await expect(
			combineSources([fakeSource("one", ["/a"]), broken]).discover(),
		).rejects.toThrow("boom");
	});
});
