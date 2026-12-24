// Module customization hooks behind without-zstd-register.mjs. They cover `import` of node:zlib
// only (require() is handled by the register file, which edits the real exports object). Runs on
// the hooks thread, which has its own, untouched node:zlib, so it can list the real exports.
import zlib from "node:zlib";

const URL_ZLIB = "my-usage-test:zlib-without-zstd";

export async function resolve(specifier, context, nextResolve) {
	if (specifier === "node:zlib" || specifier === "zlib") {
		return { url: URL_ZLIB, shortCircuit: true };
	}
	return nextResolve(specifier, context);
}

export async function load(url, context, nextLoad) {
	if (url !== URL_ZLIB) return nextLoad(url, context);
	const names = Object.keys(zlib).filter(
		(name) => !name.toLowerCase().includes("zstd"),
	);
	const source = [
		'const z = process.getBuiltinModule("node:zlib");',
		...names.map(
			(name) => `export const ${name} = z[${JSON.stringify(name)}];`,
		),
		`export default { ${names.map((name) => `${JSON.stringify(name)}: z[${JSON.stringify(name)}]`).join(", ")} };`,
	].join("\n");
	return { format: "module", source, shortCircuit: true };
}
