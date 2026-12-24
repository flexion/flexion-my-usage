// Saves text as a file through the browser: a Blob behind a temporary link, clicked. Wiring only -
// excluded from the coverage gate as a humble object (vitest.config.ts) and held branch-free by
// scripts/branch-guard.ts, the way main.tsx is. What goes in the file is decided by lib/csv.ts.
const REVOKE_DELAY_MS = 1000;

export function saveFile(filename: string, text: string): void {
	const url = URL.createObjectURL(
		new Blob([text], { type: "text/csv;charset=utf-8" }),
	);
	const link = document.createElement("a");
	link.href = url;
	link.download = filename;
	link.click();
	// Not at once: older Safari starts the download after click() returns and needs the URL still.
	setTimeout(() => URL.revokeObjectURL(url), REVOKE_DELAY_MS);
}
