// The version `my-usage --version` prints: the `version` field of the package.json text that
// ships with the program. Pure (text in, string out) so the one real file read stays in
// src/index.ts, and so a package.json without a usable version is a covered failure rather than
// "undefined" on stdout.

export function parsePackageVersion(packageJson: string): string {
	const parsed: unknown = JSON.parse(packageJson);
	const version = (parsed as { version?: unknown } | null)?.version;
	if (typeof version !== "string" || version === "") {
		throw new Error('package.json has no "version" string');
	}
	return version;
}
