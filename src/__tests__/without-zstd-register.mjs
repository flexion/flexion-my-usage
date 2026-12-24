// Preload for a child process (node --import <this file>): approximates the node:zlib of a Node
// that predates zstd (added in 22.15, and absent from 23.0-23.7). Every other zlib export is
// left as it is. Used by src/index.integration.test.ts to check that the entry point still starts,
// and so can still print the Node upgrade message, on such a Node.
//
// Two things are needed, because the two module systems see node:zlib differently:
// - require("node:zlib") and process.getBuiltinModule("node:zlib") hand back the real exports
//   object. Deleting the zstd keys from it makes `const { createZstdDecompress } = require(...)`
//   yield undefined, as on an older Node (undici's decompress interceptor does exactly that).
// - ESM named exports are fixed when Node starts, so a static `import { zstdX } from "node:zlib"`
//   would still link whatever the object holds now. The module customization hook (see
//   without-zstd-hooks.mjs) swaps in a node:zlib for `import` that lacks the zstd names.
//
// Not covered: the hook thread keeps the real node:zlib, and anything that grabbed zlib before
// this file ran (nothing does under `node --import`).
import { register } from "node:module";

const zlib = process.getBuiltinModule("node:zlib");
for (const name of Object.keys(zlib)) {
	if (name.toLowerCase().includes("zstd")) delete zlib[name];
}

register("./without-zstd-hooks.mjs", import.meta.url);
