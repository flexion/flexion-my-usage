// The CSV export's text (myusage-gow.18), ported from the forked dashboard's team cost export for
// one person: one row per day, source, provider and model. Plain data in, plain text out - the download
// itself (a Blob and a link) is saveFile.ts's, so everything that decides what the file says is
// here and tested.
import type { DayBucket, ProjectTotals, UsageRow } from "../../usage-payload";
import { CUSTOM_WINDOW, type WindowSelection } from "../../usage-window";
import { projectLabel } from "./projects";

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
	"unpriced_tokens",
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
				csvCell(row.unpricedTokens),
			].join(","),
		);
	}
	return `${lines.join("\r\n")}\r\n`;
}

/** The summary's columns: the detail's, less the day, which it sums away. */
const SUMMARY_CSV_HEADER = USAGE_CSV_HEADER.slice(1);

/**
 * Notional cost in millionths of a dollar, read back from the text the detail file prints for it
 * (cost rounds the exact binary value, which a float product rounded half-up can disagree with
 * near a half-micro), so sums of it add up exactly to the detail file's lines.
 */
const micros = (value: number): number => Math.round(Number(cost(value)) * 1e6);

/** -1, 0 or 1 by code-unit order, so the order never depends on the machine's locale. */
const compare = (a: string, b: string): number => Number(a > b) - Number(a < b);

type Sums = {
	responses: number;
	tokens: [number, number, number, number, number];
	micros: number;
	unpriced: number;
};

/**
 * The summary by model: the header, then one line per source, provider and model with its
 * responses, five token counts, notional cost and unpriced tokens summed over the window, largest cost first
 * (then most tokens, then model, source and provider name), then a TOTAL line. Each cost is summed in the six places the
 * detail file prints, so the lines add up to the TOTAL, and the TOTAL to the detail file's lines.
 */
export function summaryCsv(rows: UsageRow[]): string {
	const groups = new Map<
		string,
		{ source: string; provider: string; model: string; sums: Sums }
	>();
	const total: Sums = {
		responses: 0,
		tokens: [0, 0, 0, 0, 0],
		micros: 0,
		unpriced: 0,
	};
	const add = (sums: Sums, row: UsageRow): void => {
		sums.responses += row.responses;
		sums.tokens[0] += row.input;
		sums.tokens[1] += row.output;
		sums.tokens[2] += row.cacheRead;
		sums.tokens[3] += row.cacheWrite;
		sums.tokens[4] += row.reasoning;
		sums.micros += micros(row.notionalCost);
		sums.unpriced += row.unpricedTokens;
	};
	for (const row of rows) {
		const key = JSON.stringify([row.source, row.provider, row.model]);
		let group = groups.get(key);
		if (group === undefined) {
			group = {
				source: row.source,
				provider: row.provider,
				model: row.model,
				sums: {
					responses: 0,
					tokens: [0, 0, 0, 0, 0],
					micros: 0,
					unpriced: 0,
				},
			};
			groups.set(key, group);
		}
		add(group.sums, row);
		add(total, row);
	}
	const tokenCount = (sums: Sums): number =>
		sums.tokens.reduce((n, t) => n + t, 0);
	const ordered = [...groups.values()].sort(
		(a, b) =>
			b.sums.micros - a.sums.micros ||
			tokenCount(b.sums) - tokenCount(a.sums) ||
			compare(a.model, b.model) ||
			compare(a.source, b.source) ||
			compare(a.provider, b.provider),
	);
	const line = (
		source: string,
		provider: string,
		model: string,
		sums: Sums,
	): string =>
		[
			csvCell(source),
			csvCell(provider),
			csvCell(model),
			csvCell(sums.responses),
			...sums.tokens.map(csvCell),
			cost(sums.micros / 1e6),
			csvCell(sums.unpriced),
		].join(",");
	const lines = [
		SUMMARY_CSV_HEADER.map(csvCell).join(","),
		...ordered.map((g) => line(g.source, g.provider, g.model, g.sums)),
		line("TOTAL", "", "", total),
	];
	return `${lines.join("\r\n")}\r\n`;
}

/** The summary's download name: the detail file's, with -by-model before .csv. */
export function summaryFilename(filename: string): string {
	return filename.replace(/\.csv$/, "-by-model.csv");
}

/** The projects file's columns. */
const PROJECTS_CSV_HEADER = [
	"project",
	"path",
	"responses",
	"tokens",
	"notional_cost_usd",
] as const;

/**
 * The projects file: the header, then one line per folder, not per label: the label the Projects
 * table shows (so a worktree reads as its repository), the full folder path as recorded, its
 * responses, tokens and notional cost, costliest first (then most tokens, then label and path),
 * then a TOTAL line. Two folders that share a label stay two lines, told apart by their paths.
 * Usage with no folder is a line whose label and path are both what the table calls it. Each
 * cost is summed in the six places printed, so the lines add up to the TOTAL.
 */
export function projectsCsv(projects: ProjectTotals[]): string {
	const folders = projects
		.map((entry) => ({
			label: projectLabel(entry.project),
			path: entry.project,
			responses: entry.responses,
			tokens: entry.tokens,
			micros: micros(entry.notionalCost),
		}))
		.sort(
			(a, b) =>
				b.micros - a.micros ||
				b.tokens - a.tokens ||
				compare(a.label, b.label) ||
				compare(a.path, b.path),
		);
	const line = (
		label: string,
		path: string,
		responses: number,
		tokens: number,
		costMicros: number,
	): string =>
		[
			csvCell(label),
			csvCell(path),
			csvCell(responses),
			csvCell(tokens),
			cost(costMicros / 1e6),
		].join(",");
	const sum = (pick: (f: (typeof folders)[number]) => number): number =>
		folders.reduce((n, f) => n + pick(f), 0);
	const lines = [
		PROJECTS_CSV_HEADER.map(csvCell).join(","),
		...folders.map((f) =>
			line(f.label, f.path, f.responses, f.tokens, f.micros),
		),
		line(
			"TOTAL",
			"",
			sum((f) => f.responses),
			sum((f) => f.tokens),
			sum((f) => f.micros),
		),
	];
	return `${lines.join("\r\n")}\r\n`;
}

/** The projects file's download name: the detail file's, with -by-project before .csv. */
export function projectsFilename(filename: string): string {
	return filename.replace(/\.csv$/, "-by-project.csv");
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
