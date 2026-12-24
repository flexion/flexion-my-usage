// The CSV export's text (myusage-gow.18), ported from the forked dashboard's team cost export for
// one person: one row per day, source, provider and model. Plain data in, plain text out - the download
// itself (a Blob and a link) is saveFile.ts's, so everything that decides what the file says is
// here and tested.
import type { DayBucket, UsageRow } from "../../usage-payload";
import { CUSTOM_WINDOW, type WindowSelection } from "../../usage-window";

/** The columns, in order. Snake case with units, so a spreadsheet's column names read plainly. */
const USAGE_CSV_HEADER = [
	"date",
	"source",
	"provider",
	"model",
	"responses",
	"input_tokens",
	"output_tokens",
	"cache_read_tokens",
	"cache_write_tokens",
	"reasoning_tokens",
	"notional_cost_usd",
] as const;

/**
 * Characters that make a spreadsheet read a cell as a formula when they lead it (OWASP's CSV
 * injection list): = + - @, and tab and carriage return, which some programs skip before looking.
 */
const FORMULA_LEAD = /^[=+\-@\t\r]/;

/** A character that forces a field into quotes under RFC 4180. */
const NEEDS_QUOTES = /[",\r\n]/;

/**
 * One field. Text that would start a formula gets a leading apostrophe, which spreadsheets show
 * as nothing and treat as "this is text"; then, per RFC 4180, a field holding a comma, a quote or
 * a line break is wrapped in quotes with its quotes doubled. A number is just its digits: it
 * can't be negative here, and the sign of a number is not a formula.
 */
export function csvCell(value: string | number): string {
	if (typeof value === "number") return String(value);
	const text = FORMULA_LEAD.test(value) ? `'${value}` : value;
	return NEEDS_QUOTES.test(text) ? `"${text.replaceAll('"', '""')}"` : text;
}

/** Notional cost to six places: finer than a token's price, and free of float-sum noise. */
function cost(value: number): string {
	return value.toFixed(6);
}

/**
 * The export: the header, then one line per row, each ending in CRLF as RFC 4180 has it. A window
 * with no usage is just the header.
 */
export function usageCsv(rows: UsageRow[]): string {
	const lines = [USAGE_CSV_HEADER.map(csvCell).join(",")];
	for (const row of rows) {
		lines.push(
			[
				csvCell(row.day),
				csvCell(row.source),
				csvCell(row.provider),
				csvCell(row.model),
				csvCell(row.responses),
				csvCell(row.input),
				csvCell(row.output),
				csvCell(row.cacheRead),
				csvCell(row.cacheWrite),
				csvCell(row.reasoning),
				cost(row.notionalCost),
			].join(","),
		);
	}
	return `${lines.join("\r\n")}\r\n`;
}

/**
 * The download's name: the window, the source when one is chosen, and the days it spans, e.g.
 * my-usage-30d-2026-08-03-to-2026-09-01.csv or my-usage-30d-claude-2026-08-03-to-2026-09-01.csv.
 * A custom range is named "custom", beside its days.
 * `days` is never empty: aggregateDaily always returns the whole window, quiet days included.
 */
export function csvFilename(
	window: WindowSelection,
	days: DayBucket[],
	source: string | null = null,
): string {
	const named = source === null ? "" : `-${source}`;
	const name = typeof window === "string" ? window : CUSTOM_WINDOW;
	return `my-usage-${name}${named}-${days[0]?.day}-to-${days.at(-1)?.day}.csv`;
}
