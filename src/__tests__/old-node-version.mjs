// Preload for a child process (node --import tsx --import <this file>): makes the process report
// Node 22.14.0 in process.versions.node, the last Node before node:zlib gained zstd, which is
// below the supported floor. src/index.integration.test.ts uses it so the no-arguments run always
// reaches the Node-version preflight (src/cli.ts) and prints the upgrade message, whatever Node
// the tests themselves run under; without it, on a Node at or above the floor that run would go
// on to start the dashboard server. --version and --help are answered before the preflight, so
// the spoof does not change them.
//
// Load it after tsx: tsx may look at the Node version while it starts. process.versions is
// configurable, so redefining the property is enough.
export const SPOOFED_NODE_VERSION = "22.14.0";

Object.defineProperty(process, "versions", {
	value: { ...process.versions, node: SPOOFED_NODE_VERSION },
	configurable: true,
	enumerable: true,
	writable: true,
});
