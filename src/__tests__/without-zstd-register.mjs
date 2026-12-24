// Preload for a child process (node --import <this file>): approximates the node:zlib of a Node
// that predates zstd (added in 22.15, and absent from 23.0-23.7). Every other zlib export is
// left as it is. Used by src/index.integration.test.ts to check that the entry point still starts,
// and so can still print the Node upgrade message, on such a Node.
//
// Two mechanisms are used:
// - require("node:zlib") and process.getBuiltinModule("node:zlib") hand back the real exports
//   object. Deleting the zstd keys from it makes `const { createZstdDecompress } = require(...)`
//   yield undefined, as on an older Node (undici's decompress interceptor does exactly that).
//   Verified on Node 22.24: this alone also makes a static `import { zstdX } from "node:zlib"`
//   fail to link, so it is what reproduces both failure modes there.
// - A module customization hook (see without-zstd-hooks.mjs) swaps in a node:zlib for `import`
//   that lacks the zstd names. Kept as a belt-and-braces for newer Node (26), where it is not
//   verified that deleting the keys still affects the named exports of a static import: the
//   hook makes the result independent of that.
//
// Not covered: the hook thread keeps the real node:zlib, and anything that grabbed zlib before
// this file ran (nothing does under `node --import`).
import { register } from "node:module";

const zlib = process.getBuiltinModule("node:zlib");
for (const name of Object.keys(zlib)) {
	if (name.toLowerCase().includes("zstd")) delete zlib[name];
}

register("./without-zstd-hooks.mjs", import.meta.url);
