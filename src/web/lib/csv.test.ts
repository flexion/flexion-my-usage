import { describe, expect, it } from "vitest";
import type { DayBucket, UsageRow } from "../../usage-payload";
import { csvCell, csvFilename, usageCsv } from "./csv";

const usageRow = (over: Partial<UsageRow> = {}): UsageRow => ({
	day: "2026-09-01",
	source: "claude",
	provider: "anthropic",
	model: "claude-sonnet-4-5",
	responses: 1,
	input: 0,
	output: 0,
	cacheRead: 0,
	cacheWrite: 0,
	reasoning: 0,
	notionalCost: 0,
	...over,
});

/** A small RFC 4180 reader, so the tests check what a spreadsheet would see, not the writer's own idea of it. */
function parseCsv(text: string): string[][] {
	const records: string[][] = [];
	let record: string[] = [];
	let cell = "";
	let quoted = false;
	for (let i = 0; i < text.length; i++) {
		const c = text[i];
		if (quoted) {
			if (c !== '"') cell += c;
			else if (text[i + 1] === '"') {
				cell += '"';
				i++;
			} else quoted = false;
		} else if (c === '"') quoted = true;
		else if (c === ",") {
			record.push(cell);
			cell = "";
		} else if (c === "\r" && text[i + 1] === "\n") {
			record.push(cell);
			records.push(record);
			record = [];
			cell = "";
			i++;
		} else cell += c;
	}
	return records;
}

describe("csvCell", () => {
	it.each([
		["plain", "plain"],
		["claude-sonnet-4-5", "claude-sonnet-4-5"],
		["", ""],
		["a b", "a b"],
	])("leaves %j as it is", (value, out) => {
		expect(csvCell(value)).toBe(out);
	});

	it.each([
		["a,b", '"a,b"'],
		['say "hi"', '"say ""hi"""'],
		["two\nlines", '"two\nlines"'],
		["cr\rhere", '"cr\rhere"'],
		["crlf\r\nhere", '"crlf\r\nhere"'],
		['"', '""""'],
	])("quotes %j, doubling any quote inside", (value, out) => {
		expect(csvCell(value)).toBe(out);
	});

	it.each(["=1+1", "+1", "-1", "@SUM(A1)", "\tx", "\rx"])(
		"neutralizes %j with a leading apostrophe so a spreadsheet reads it as text",
		(value) => {
			const out = csvCell(value);
			expect(parseCsv(`${out}\r\n`)).toEqual([[`'${value}`]]);
		},
	);

	it("neutralizes first, then quotes: a formula with a comma stays one inert cell", () => {
		expect(csvCell('=HYPERLINK("http://x","y")')).toBe(
			`"'=HYPERLINK(""http://x"",""y"")"`,
		);
	});

	it("only looks at the first character", () => {
		expect(csvCell("a=b")).toBe("a=b");
		expect(csvCell("a-b")).toBe("a-b");
		expect(csvCell("x@y")).toBe("x@y");
	});

	it("writes a number as its digits, with no apostrophe or quoting", () => {
		expect(csvCell(0)).toBe("0");
		expect(csvCell(1234567)).toBe("1234567");
	});
});

// The columns again, written out here rather than read from csv.ts, so the tests below index
// by name against a header the file itself doesn't get to define.
const COLUMNS = [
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

describe("usageCsv", () => {
	it("starts with the header: date, source, provider, model, responses, the five token buckets, then notional cost", () => {
		expect(usageCsv([])).toBe(
			"date,source,provider,model,responses,input_tokens,output_tokens,cache_read_tokens,cache_write_tokens,reasoning_tokens,notional_cost_usd\r\n",
		);
	});

	it("writes one CRLF-terminated line per row, in the header's column order", () => {
		const text = usageCsv([
			usageRow({
				responses: 3,
				input: 10,
				output: 20,
				cacheRead: 30,
				cacheWrite: 40,
				reasoning: 50,
				notionalCost: 1.5,
			}),
			usageRow({
				day: "2026-09-02",
				source: "codex",
				provider: "openai",
				model: "gpt-5",
			}),
		]);
		expect(text.endsWith("\r\n")).toBe(true);
		expect(text.replace(/\r\n/g, "")).not.toMatch(/[\r\n]/);
		expect(parseCsv(text)).toEqual([
			[...COLUMNS],
			[
				"2026-09-01",
				"claude",
				"anthropic",
				"claude-sonnet-4-5",
				"3",
				"10",
				"20",
				"30",
				"40",
				"50",
				"1.500000",
			],
			[
				"2026-09-02",
				"codex",
				"openai",
				"gpt-5",
				"1",
				"0",
				"0",
				"0",
				"0",
				"0",
				"0.000000",
			],
		]);
	});

	it("quotes and neutralizes the text columns, and a read-back gives the neutralized text", () => {
		const text = usageCsv([
			usageRow({
				source: 'a,"b"',
				provider: "-x",
				model: "=cmd|' /C calc'!A0",
			}),
		]);
		expect(parseCsv(text)[1]?.slice(1, 4)).toEqual([
			'a,"b"',
			"'-x",
			"'=cmd|' /C calc'!A0",
		]);
		expect(parseCsv(text)[1]).toHaveLength(COLUMNS.length);
	});

	it("keeps a cost to six places, so a floating sum doesn't print as 0.30000000000000004", () => {
		const cell = (notionalCost: number) =>
			parseCsv(usageCsv([usageRow({ notionalCost })]))[1]?.at(-1);
		expect(cell(0.1 + 0.2)).toBe("0.300000");
		expect(cell(0.0000045)).toBe("0.000005");
		expect(cell(12)).toBe("12.000000");
	});

	it("adds up to the totals of the rows it was given", () => {
		const rows = [
			usageRow({ responses: 2, input: 5, output: 7, notionalCost: 0.125 }),
			usageRow({
				day: "2026-09-02",
				responses: 3,
				cacheRead: 11,
				reasoning: 2,
				notionalCost: 0.5,
			}),
			usageRow({
				source: "codex",
				responses: 1,
				cacheWrite: 4,
				notionalCost: 0.25,
			}),
		];
		const body = parseCsv(usageCsv(rows)).slice(1);
		const column = (name: (typeof COLUMNS)[number]) =>
			body.reduce((n, line) => n + Number(line[COLUMNS.indexOf(name)]), 0);
		expect(body).toHaveLength(rows.length);
		expect(column("responses")).toBe(6);
		expect(column("input_tokens")).toBe(5);
		expect(column("output_tokens")).toBe(7);
		expect(column("cache_read_tokens")).toBe(11);
		expect(column("cache_write_tokens")).toBe(4);
		expect(column("reasoning_tokens")).toBe(2);
		expect(column("notional_cost_usd")).toBeCloseTo(0.875, 9);
	});
});

describe("csvFilename", () => {
	const day = (name: string) => ({ day: name }) as DayBucket;

	it("names the window and the days it spans", () => {
		expect(
			csvFilename("30d", [
				day("2026-08-03"),
				day("2026-08-04"),
				day("2026-09-01"),
			]),
		).toBe("my-usage-30d-2026-08-03-to-2026-09-01.csv");
		expect(csvFilename("mtd", [day("2026-09-01")])).toBe(
			"my-usage-mtd-2026-09-01-to-2026-09-01.csv",
		);
	});

	it('names a custom range "custom", with its first and last day', () => {
		expect(
			csvFilename({ from: "2026-03-01", to: "2026-03-10" }, [
				day("2026-03-01"),
				day("2026-03-10"),
			]),
		).toBe("my-usage-custom-2026-03-01-to-2026-03-10.csv");
		expect(
			csvFilename(
				{ from: "2026-03-01", to: "2026-03-10" },
				[day("2026-03-01"), day("2026-03-10")],
				"claude",
			),
		).toBe("my-usage-custom-claude-2026-03-01-to-2026-03-10.csv");
	});

	it("names the source when one source's usage is what is exported", () => {
		expect(
			csvFilename("7d", [day("2026-08-26"), day("2026-09-01")], "claude"),
		).toBe("my-usage-7d-claude-2026-08-26-to-2026-09-01.csv");
		expect(csvFilename("7d", [day("2026-09-01")], null)).toBe(
			"my-usage-7d-2026-09-01-to-2026-09-01.csv",
		);
	});
});
