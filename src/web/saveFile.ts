// Saves text as a file through the browser: a Blob behind a temporary link, clicked. Wiring only -
// excluded from the coverage gate as a humble object (vitest.config.ts) and held branch-free by
// scripts/branch-guard.ts, the way main.tsx is. What goes in the file is decided by lib/csv.ts.
export function saveFile(filename: string, text: string): void {
	const url = URL.createObjectURL(
		new Blob([text], { type: "text/csv;charset=utf-8" }),
	);
	const link = document.createElement("a");
	link.href = url;
	link.download = filename;
	link.click();
	URL.revokeObjectURL(url);
}
