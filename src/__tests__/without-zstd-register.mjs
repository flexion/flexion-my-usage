// Preload for a child process (node --import <this file>): makes node:zlib look like the one an
// older Node ships, which has no zstd functions (they arrived in Node 22.15). Every other zlib
// export is passed through untouched. Used by src/index.integration.test.ts to prove the entry
// point still starts, and so can still print the Node upgrade message, on such a Node.
import { register } from "node:module";

register("./without-zstd-hooks.mjs", import.meta.url);
