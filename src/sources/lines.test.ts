import { createWriteStream } from "node:fs";
import { open, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { Readable } from "node:stream";
import { pipeline } from "node:stream/promises";
import { fileURLToPath } from "node:url";
import { createZstdCompress, zstdCompressSync } from "node:zlib";
import { describe, expect, it } from "vitest";
import { makeFixtureDir } from "../__tests__/test-fixture-root.js";
import { fileLines } from "./lines.js";

// Real temporary files, read back through the module's public iterator: no fs or zlib mocks.

const fixtureDir = makeFixtureDir(
	fileURLToPath(
		new URL("../../node_modules/.cache/my-usage-tests/lines/", import.meta.url),
	),
);

let counter = 0;

async function write(name: string, content: string | Buffer): Promise<string> {
	const path = join(await fixtureDir(), `${counter++}-${name}`);
	await writeFile(path, content);
	return path;
}

async function collect(
	path: string,
	options?: { chunkSize?: number; maxLineBytes?: number },
): Promise<string[]> {
	const lines: string[] = [];
	for await (const line of fileLines(path, options)) lines.push(line);
	return lines;
}

describe("fileLines", () => {
	it("yields each line of a file, without its newline", async () => {
		const path = await write("a.jsonl", "one\ntwo\nthree\n");

		expect(await collect(path)).toEqual(["one", "two", "three"]);
	});

	it("yields a line that is split across two chunks whole", async () => {
		const path = await write("a.jsonl", "abcdefgh\nijklmnop\n");

		// 12 bytes a chunk: the first line ends in chunk one, the second begins there.
		expect(await collect(path, { chunkSize: 12 })).toEqual([
			"abcdefgh",
			"ijklmnop",
		]);
		// And a chunk smaller than any line splits each of them many times over.
		expect(await collect(path, { chunkSize: 3 })).toEqual([
			"abcdefgh",
			"ijklmnop",
		]);
	});

	it("yields the same lines at every chunk size, one byte included", async () => {
		const content = '{"a":1}\n\n{"b":2}\nlast';
		const path = await write("a.jsonl", content);

		for (const chunkSize of [1, 2, 5, 16, 1024]) {
			expect(await collect(path, { chunkSize })).toEqual([
				'{"a":1}',
				"",
				'{"b":2}',
				"last",
			]);
		}
	});

	it("decodes a multi-byte character that is split across two chunks", async () => {
		// 2-byte, 3-byte and 4-byte characters; a one-byte chunk splits every one of them.
		const text = "é€😀";
		const path = await write("a.jsonl", `${text}\n${text}${text}\n`);

		expect(await collect(path, { chunkSize: 1 })).toEqual([
			text,
			`${text}${text}`,
		]);
		expect(await collect(path, { chunkSize: 3 })).toEqual([
			text,
			`${text}${text}`,
		]);
	});

	it("yields a last line with no trailing newline", async () => {
		const path = await write("a.jsonl", "one\ntwo");

		expect(await collect(path)).toEqual(["one", "two"]);
		expect(await collect(path, { chunkSize: 2 })).toEqual(["one", "two"]);
	});

	it("yields nothing for an empty file", async () => {
		const path = await write("empty.jsonl", "");

		expect(await collect(path)).toEqual([]);
		expect(await collect(path, { chunkSize: 1 })).toEqual([]);
	});

	describe("zstd-compressed files", () => {
		const text = "one\ntwo é€😀\nthree";

		it("decompresses a file whose name ends in .zst", async () => {
			const path = await write(
				"a.jsonl.zst",
				zstdCompressSync(Buffer.from(text)),
			);

			expect(await collect(path)).toEqual(["one", "two é€😀", "three"]);
		});

		it("yields the same lines at every chunk size, with characters split across chunks", async () => {
			const path = await write(
				"a.jsonl.zst",
				zstdCompressSync(Buffer.from(text)),
			);

			for (const chunkSize of [1, 3, 16]) {
				expect(await collect(path, { chunkSize })).toEqual([
					"one",
					"two é€😀",
					"three",
				]);
			}
		});

		it("decodes a character the decompressor's own output chunks cut in two", async () => {
			// The decompressor hands out its output in pieces of at most 16 KiB. This one line is far
			// longer and compresses to a few hundred bytes, so some piece ends inside a character.
			const long = "é€😀".repeat(5000);
			const path = await write(
				"long.jsonl.zst",
				zstdCompressSync(Buffer.from(`one\n${long}\nthree`)),
			);

			for (const chunkSize of [undefined, 16]) {
				expect(await collect(path, { chunkSize })).toEqual([
					"one",
					long,
					"three",
				]);
			}
		});

		it("yields nothing for a compressed empty file", async () => {
			const path = await write(
				"empty.jsonl.zst",
				zstdCompressSync(Buffer.from("")),
			);

			expect(await collect(path)).toEqual([]);
		});

		it("rejects a file that is not valid zstd", async () => {
			const path = await write("bad.jsonl.zst", "not zstd");

			await expect(collect(path)).rejects.toMatchObject({
				code: "ZSTD_error_prefix_unknown",
			});
		});
	});

	describe("the line cap", () => {
		it("drops a line over the cap and yields the lines after it", async () => {
			const path = await write(
				"a.jsonl",
				`before\n${"x".repeat(50)}\nafter\nlast`,
			);

			for (const chunkSize of [4, 16, 1024]) {
				expect(await collect(path, { chunkSize, maxLineBytes: 10 })).toEqual([
					"before",
					"after",
					"last",
				]);
			}
		});

		it("keeps a line of exactly the cap and drops one a byte over", async () => {
			const path = await write(
				"a.jsonl",
				`${"a".repeat(10)}\n${"b".repeat(11)}\n`,
			);

			expect(await collect(path, { maxLineBytes: 10 })).toEqual([
				"a".repeat(10),
			]);
		});

		it("counts bytes, not characters", async () => {
			const path = await write(
				"a.jsonl",
				`${"é".repeat(5)}\n${"é".repeat(6)}\n`,
			);

			expect(await collect(path, { chunkSize: 3, maxLineBytes: 10 })).toEqual([
				"é".repeat(5),
			]);
		});

		it("drops a last line over the cap that has no trailing newline", async () => {
			const path = await write("a.jsonl", `ok\n${"x".repeat(50)}`);

			expect(await collect(path, { maxLineBytes: 10 })).toEqual(["ok"]);
		});
	});

	describe("a file too large to read whole", () => {
		it("reads past a gap of over 2 GiB, which readFile refuses outright", async () => {
			// A sparse file: a line at the start and one beyond 2 GiB, with nothing but a hole between,
			// which takes no disk. readFile throws ERR_FS_FILE_TOO_LARGE on it. The hole is one
			// line far over the cap, so it is dropped and the line after it is still read.
			const path = join(await fixtureDir(), `${counter++}-sparse.jsonl`);
			const file = await open(path, "w");
			try {
				await file.write("before\n", 0);
				await file.write("\nafter\n", 2 ** 31 + 16);
			} finally {
				await file.close();
			}

			// Buffers outside the heap are what a retained over-cap line would fill (about 2 GiB if
			// every piece of the hole were kept), so the peak is sampled while the file is read.
			let peak = 0;
			const sampler = setInterval(() => {
				peak = Math.max(peak, process.memoryUsage().arrayBuffers);
			}, 5);
			try {
				expect(await collect(path, { chunkSize: 1024 * 1024 })).toEqual([
					"before",
					"after",
				]);
			} finally {
				clearInterval(sampler);
			}

			expect(peak).toBeLessThan(1024 * 1024 * 1024);
		}, 60_000);

		it("reads a zstd file whose one frame decompresses to far more than a string can hold", async () => {
			// 600 MiB of "x" in one line, between two short ones, in a single zstd frame (not several
			// concatenated: Node's decoder stops after the first). Read whole, it would be one string
			// past the 512 MB limit, so only a stream gets through; the line is over the cap and dropped.
			// Buffers outside the heap are sampled each time a line is yielded: a timer cannot, since a
			// synchronous decompress blocks it. Decompressing the whole file into one Buffer before
			// splitting would hold over 1 GiB there, while a stream holds under 100 MiB.
			const path = join(await fixtureDir(), `${counter++}-big.jsonl.zst`);
			const block = Buffer.alloc(1024 * 1024, "x");
			async function* content() {
				yield "before\n";
				for (let i = 0; i < 600; i++) yield block;
				yield "\nafter\n";
			}
			await pipeline(
				Readable.from(content()),
				createZstdCompress(),
				createWriteStream(path),
			);

			const lines: string[] = [];
			let peak = 0;
			for await (const line of fileLines(path)) {
				lines.push(line);
				peak = Math.max(peak, process.memoryUsage().arrayBuffers);
			}

			expect(lines).toEqual(["before", "after"]);
			expect(peak).toBeLessThan(512 * 1024 * 1024);
		}, 60_000);
	});

	describe("a file that cannot be opened", () => {
		it("rejects with the file system's error for a missing file", async () => {
			const path = join(await fixtureDir(), "missing.jsonl");

			await expect(collect(path)).rejects.toThrow(/ENOENT/);
		});

		it("rejects with the file system's error for a missing compressed file", async () => {
			const path = join(await fixtureDir(), "missing.jsonl.zst");

			await expect(collect(path)).rejects.toThrow(/ENOENT/);
		});
	});
});
