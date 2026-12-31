// Number formatters for the page, ported from the forked dashboard's own. Every one is total:
// NaN (or anything else non-finite that `Number(n) || 0` folds away) formats as zero, never as
// "NaN".

/**
 * A dollar amount. Small values (< $0.01) show 4 decimal places; everything else shows 2, with commas
 * between the thousands. e.g. "$12.34", "$12,345.68" or "$0.0045".
 */
export function formatCurrency(n: number): string {
	const v = Number(n) || 0;
	if (v === 0) return "$0.00";
	if (Math.abs(v) < 0.01) return `$${v.toFixed(4)}`;
	// Round first, then group: grouping the unrounded number would miss a carry into a new group
	// (999.999 is "$1,000.00"). Commas by hand, not toLocaleString, so they hold in any locale.
	return `$${v.toFixed(2).replace(/\B(?=(\d{3})+\.)/g, ",")}`;
}

/**
 * A price in USD per million tokens, as exact as the price is: at least cents ("$3.00") and as
 * many more places as it has ("$0.075"), never rounded to a figure it is not.
 */
export function formatRate(perMillion: number): string {
	const trimmed = perMillion.toFixed(10).replace(/0+$/, "");
	const places = trimmed.length - trimmed.indexOf(".") - 1;
	return `$${perMillion.toFixed(Math.max(2, places))}`;
}

/**
 * A token count with k/M/B suffixes; under 1k, a rounded integer. e.g. "7.06B", "1.20M",
 * "42.0k", "999". Each unit is chosen after rounding, so 999,999 reads "1.00M" and 999.5 reads
 * "1.0k", never "1000.0k" or "1000".
 */
export function formatTokens(n: number): string {
	const v = Number(n) || 0;
	if (v === 0) return "0";
	const abs = Math.abs(v);
	if (abs >= 1e9 || Number((abs / 1e6).toFixed(2)) >= 1000) {
		return `${(v / 1e9).toFixed(2)}B`;
	}
	if (abs >= 1e6 || Number((abs / 1e3).toFixed(1)) >= 1000) {
		return `${(v / 1e6).toFixed(2)}M`;
	}
	if (abs >= 1e3 || Math.round(abs) >= 1000) return `${(v / 1e3).toFixed(1)}k`;
	return String(Math.round(v));
}

/**
 * An integer with thousands separators, e.g. "1,234,567". Pinned to en-US rather than the
 * browser's locale (the one change from the forked dashboard's version) so the separators
 * match the dollar and token figures beside it, which are never localized.
 */
export function formatInt(n: number): string {
	return (Number(n) || 0).toLocaleString("en-US");
}

/** A 0-1 ratio as a one-decimal percentage, e.g. "93.3%"; "-" for a ratio that couldn't be measured. */
export function formatPercent(ratio: number | null): string {
	return ratio === null ? "-" : `${(ratio * 100).toFixed(1)}%`;
}

/**
 * A response time given in milliseconds: "850 ms", "2.5 s", "1 min 30 s". Each unit is chosen
 * after rounding, so 999.6 ms reads "1.0 s" and 59.96 s reads "1 min 0 s", never "1000 ms" or
 * "60.0 s". "-" for anything that is not a positive, finite duration: not reported, like
 * formatPercent(null), never a made-up "0 ms".
 */
export function formatDuration(ms: number): string {
	if (!Number.isFinite(ms) || ms <= 0) return "-";
	if (ms < 999.5) return `${Math.max(1, Math.round(ms))} ms`;
	if (ms < 59_950) return `${(ms / 1000).toFixed(1)} s`;
	const seconds = Math.round(ms / 1000);
	return `${Math.floor(seconds / 60)} min ${seconds % 60} s`;
}
