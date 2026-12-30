import { createReadStream } from "node:fs";
import { pipeline } from "node:stream";

// The lines of a session file, read as a stream: a transcript or rollout can be many gigabytes,
// far past what one string (about 512 MB) or readFile (2 GiB) can hold, and only one line is ever
// needed at a time. A file whose name ends in .zst is zstd-compressed and is decompressed as it is
// read.
//
// The bytes are split on the newline byte before any of them is decoded, so a UTF-8 character cut
// by a chunk boundary, or a line cut by one, comes out whole. A line longer than maxLineBytes
// (64 MiB, which is more than any usage line needs) is passed over like a line that is not JSON:
// its bytes are not kept, and the lines after it are still read. A line is yielded without its
// newline; a last line with no newline is yielded; no empty line follows a final newline.

const NEWLINE = 0x0a;
const DEFAULT_MAX_LINE_BYTES = 64 * 1024 * 1024;
const COMPRESSED = /\.zst$/;

export interface LinesOptions {
	/** How many bytes of the file one read takes; the stream's own default when not given. */
	chunkSize?: number;
	/** The longest line, in bytes, that is yielded; a longer one is dropped. 64 MiB by default. */
	maxLineBytes?: number;
}

// node:zlib's zstd functions only exist from Node 22.15 (and not in 23.0-23.7), so node:zlib loads
// on the first compressed file: a static named import would fail to link on an older Node, with a
// SyntaxError that lands before the Node-version preflight in cli.ts can print its upgrade message.
async function bytesOf(
	path: string,
	chunkSize: number | undefined,
): Promise<AsyncIterable<Buffer>> {
	const file = createReadStream(path, { highWaterMark: chunkSize });
	if (!COMPRESSED.test(path)) return file;
	const { createZstdDecompress } = await import("node:zlib");
	// pipeline hands a read error (a missing file) on to the decompressor, which is what is
	// iterated, and tears both streams down when the caller stops reading early. The error reaches
	// the caller through the iteration, so the callback has nothing to add.
	return pipeline(file, createZstdDecompress(), () => undefined);
}

export async function* fileLines(
	path: string,
	options: LinesOptions = {},
): AsyncIterable<string> {
	const maxLineBytes = options.maxLineBytes ?? DEFAULT_MAX_LINE_BYTES;
	// The pieces of the line being read, and whether it is over the cap and being skipped.
	let parts: Buffer[] = [];
	let size = 0;
	let skipping = false;
	for await (const chunk of await bytesOf(path, options.chunkSize)) {
		let start = 0;
		while (start < chunk.length) {
			const end = chunk.indexOf(NEWLINE, start);
			const stop = end === -1 ? chunk.length : end;
			if (!skipping) {
				parts.push(chunk.subarray(start, stop));
				size += stop - start;
				if (size > maxLineBytes) {
					skipping = true;
					parts = [];
					size = 0;
				}
			}
			if (end === -1) break;
			if (!skipping) yield Buffer.concat(parts).toString("utf8");
			parts = [];
			size = 0;
			skipping = false;
			start = end + 1;
		}
	}
	if (size > 0) yield Buffer.concat(parts).toString("utf8");
}
