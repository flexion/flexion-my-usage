// Preload for a child process (node --import <this file>): approximates the node:zlib of a Node
// that predates zstd (added in 22.15, and absent from 23.0-23.7). Every other zlib export is
// left as it is. Used by src/index.integration.test.ts to check that the entry point still starts,
// and so can still print the Node upgrade message, on such a Node.
//
// process.getBuiltinModule("node:zlib") and require("node:zlib") hand back the real exports
// object. Deleting the zstd keys from it makes `const { createZstdDecompress } = require(...)`
// yield undefined, as on an older Node (undici's decompress interceptor does exactly that).
// Verified on Node 22.24: this alone also makes a static `import { zstdX } from "node:zlib"`
// fail to link, so it reproduces both failure modes there.
//
// An earlier version also registered a module customization hook (module.register) that swapped
// in a node:zlib without the zstd names for `import`, as belt-and-braces for newer Node. That was
// dropped: module.register() is deprecated on Node 26 (DEP0205) and prints a warning to stderr,
// which broke the tests that require an empty stderr. The key deletion alone is enough; that it
// still affects a static import's named exports on Node 26 is confirmed by CI only, not
// verified locally.
//
// Not covered: anything that grabbed zlib before this file ran (nothing does under
// `node --import`).
const zlib = process.getBuiltinModule("node:zlib");
for (const name of Object.keys(zlib)) {
	if (name.toLowerCase().includes("zstd")) delete zlib[name];
}
