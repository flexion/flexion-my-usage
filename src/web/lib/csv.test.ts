import { describe, expect, it } from "vitest";
import type {
	DayBucket,
	ProjectTotals,
	UsageRow,
} from "../../usage-payload";
import {
	csvCell,
	csvFilename,
	projectsCsv,
	projectsFilename,
	summaryCsv,
	summaryFilename,
	usageCsv,
} from "./csv";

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
	unpricedTokens: 0,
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
	"unpriced_tokens",
] as const;

describe("usageCsv", () => {
	it("starts with the header: date, source, provider, model, responses, the five token buckets, then notional cost and unpriced tokens", () => {
		expect(usageCsv([])).toBe(
			"date,source,provider,model,responses,input_tokens,output_tokens,cache_read_tokens,cache_write_tokens,reasoning_tokens,notional_cost_usd,unpriced_tokens\r\n",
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
				unpricedTokens: 60,
			}),
			usageRow({
				day: "2026-09-02",
				source: "codex",
				provider: "openai",
				model: "gpt-5",
				input: 7,
				unpricedTokens: 7,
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
				"60",
			],
			[
				"2026-09-02",
				"codex",
				"openai",
				"gpt-5",
				"1",
				"7",
				"0",
				"0",
				"0",
				"0",
				"0.000000",
				"7",
			],
		]);
	});

	it("writes how many of a line's tokens had no rate as the last column, and leaves the cost as given", () => {
		const text = usageCsv([
			usageRow({
				model: "mixed",
				input: 1000,
				output: 2000,
				notionalCost: 0.5,
				unpricedTokens: 2000,
			}),
			usageRow({ model: "priced", input: 5, notionalCost: 0.25 }),
		]);
		const [, mixed, priced] = parseCsv(text);
		expect(parseCsv(text)[0]?.at(-1)).toBe("unpriced_tokens");
		expect(mixed?.at(-1)).toBe("2000");
		expect(mixed?.[COLUMNS.indexOf("notional_cost_usd")]).toBe("0.500000");
		expect(priced?.at(-1)).toBe("0");
		expect(priced?.[COLUMNS.indexOf("notional_cost_usd")]).toBe("0.250000");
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
			parseCsv(usageCsv([usageRow({ notionalCost })]))[1]?.[
				COLUMNS.indexOf("notional_cost_usd")
			];
		expect(cell(0.1 + 0.2)).toBe("0.300000");
		expect(cell(0.0000045)).toBe("0.000005");
		expect(cell(12)).toBe("12.000000");
	});

	it("writes a cost of a thousand or more with no thousands separator", () => {
		const cell = (notionalCost: number) =>
			parseCsv(usageCsv([usageRow({ notionalCost })]))[1]?.[
				COLUMNS.indexOf("notional_cost_usd")
			];
		expect(cell(12345.678)).toBe("12345.678000");
		expect(cell(1234567.5)).toBe("1234567.500000");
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

	it("names Today by its one day", () => {
		expect(csvFilename("today", [day("2026-09-01")])).toBe(
			"my-usage-today-2026-09-01-to-2026-09-01.csv",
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

const SUMMARY_COLUMNS = [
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

describe("summaryCsv", () => {
	it("starts with the header: source, provider, model, responses, the five token buckets, then notional cost and unpriced tokens", () => {
		expect(parseCsv(summaryCsv([usageRow()]))[0]).toEqual([...SUMMARY_COLUMNS]);
	});

	it("sums each source, provider and model across days into one CRLF-terminated line, then a TOTAL line", () => {
		const text = summaryCsv([
			usageRow({
				day: "2026-09-01",
				responses: 2,
				input: 10,
				output: 20,
				cacheRead: 30,
				cacheWrite: 40,
				reasoning: 50,
				notionalCost: 0.25,
			}),
			usageRow({
				day: "2026-09-02",
				responses: 3,
				input: 1,
				output: 2,
				cacheRead: 3,
				cacheWrite: 4,
				reasoning: 5,
				notionalCost: 0.5,
			}),
		]);
		expect(text.split("\r\n")).toEqual([
			"source,provider,model,responses,input_tokens,output_tokens,cache_read_tokens,cache_write_tokens,reasoning_tokens,notional_cost_usd,unpriced_tokens",
			"claude,anthropic,claude-sonnet-4-5,5,11,22,33,44,55,0.750000,0",
			"TOTAL,,,5,11,22,33,44,55,0.750000,0",
			"",
		]);
	});

	it("sums the unpriced tokens of a model's days into its line, and every line into TOTAL, which equals the detail file's column", () => {
		const rows = [
			usageRow({ model: "priced", input: 100, notionalCost: 2 }),
			usageRow({ model: "ghost", output: 300, unpricedTokens: 300 }),
			usageRow({
				day: "2026-09-02",
				model: "ghost",
				output: 200,
				unpricedTokens: 200,
			}),
			usageRow({
				model: "mixed",
				input: 1000,
				cacheRead: 2000,
				notionalCost: 0.5,
				unpricedTokens: 2000,
			}),
		];
		const summary = parseCsv(summaryCsv(rows)).slice(1);
		const unpriced = (line: string[] | undefined) => line?.at(-1);
		const byModel = new Map(summary.map((line) => [line[2], unpriced(line)]));
		expect(byModel.get("priced")).toBe("0");
		expect(byModel.get("ghost")).toBe("500");
		expect(byModel.get("mixed")).toBe("2000");
		expect(summary.at(-1)?.[0]).toBe("TOTAL");
		expect(unpriced(summary.at(-1))).toBe("2500");
		const detail = parseCsv(usageCsv(rows)).slice(1);
		expect(detail.reduce((n, line) => n + Number(line.at(-1)), 0)).toBe(2500);
		expect(summary.at(-1)?.[SUMMARY_COLUMNS.indexOf("notional_cost_usd")]).toBe(
			"2.500000",
		);
	});

	it("keeps the same model under another source or provider as its own line", () => {
		const body = parseCsv(
			summaryCsv([
				usageRow({ notionalCost: 3 }),
				usageRow({ source: "codex", notionalCost: 2 }),
				usageRow({ provider: "bedrock", notionalCost: 1 }),
				usageRow({ day: "2026-09-02", notionalCost: 4 }),
			]),
		).slice(1, -1);
		expect(body.map((line) => line.slice(0, 3).join("/"))).toEqual([
			"claude/anthropic/claude-sonnet-4-5",
			"codex/anthropic/claude-sonnet-4-5",
			"claude/bedrock/claude-sonnet-4-5",
		]);
		expect(
			body.map((line) => line[SUMMARY_COLUMNS.indexOf("notional_cost_usd")]),
		).toEqual(["7.000000", "2.000000", "1.000000"]);
	});

	it("orders lines by cost, then tokens, then model, largest first, and leaves the TOTAL line last", () => {
		const rows = [
			usageRow({ model: "zeta", notionalCost: 1, input: 5 }),
			usageRow({ model: "beta", notionalCost: 1, input: 5 }),
			usageRow({ model: "alpha", notionalCost: 1, input: 5 }),
			usageRow({ model: "heavy", notionalCost: 1, cacheRead: 9 }),
			usageRow({ model: "cheap", notionalCost: 0.5, input: 1000 }),
			usageRow({ model: "free", notionalCost: 0 }),
			usageRow({ model: "dear", notionalCost: 9 }),
		];
		const body = parseCsv(summaryCsv(rows)).slice(1);
		expect(body.map((line) => line[2])).toEqual([
			"dear",
			"heavy",
			"alpha",
			"beta",
			"zeta",
			"cheap",
			"free",
			"",
		]);
		expect(body.at(-1)?.[0]).toBe("TOTAL");
	});

	it("breaks a tie in cost, tokens and model by source, then provider", () => {
		const body = parseCsv(
			summaryCsv([
				usageRow({ source: "codex", provider: "anthropic" }),
				usageRow({ source: "claude", provider: "openai" }),
				usageRow({ source: "claude", provider: "anthropic" }),
			]),
		).slice(1, -1);
		// Source first (claude before codex), then provider: provider-first would put codex/anthropic
		// ahead of claude/openai.
		expect(body.map((line) => `${line[0]}/${line[1]}`)).toEqual([
			"claude/anthropic",
			"claude/openai",
			"codex/anthropic",
		]);
	});

	it("orders by the sum over the window, not by any one day", () => {
		const body = parseCsv(
			summaryCsv([
				usageRow({ model: "spiky", day: "2026-09-01", notionalCost: 5 }),
				usageRow({ model: "steady", day: "2026-09-01", notionalCost: 2 }),
				usageRow({ model: "steady", day: "2026-09-02", notionalCost: 2 }),
				usageRow({ model: "steady", day: "2026-09-03", notionalCost: 2 }),
			]),
		).slice(1, -1);
		expect(body.map((line) => line[2])).toEqual(["steady", "spiky"]);
	});

	it("quotes a text cell that needs it and neutralises one that would read as a formula", () => {
		const body = parseCsv(
			summaryCsv([
				usageRow({
					source: "=SUM(A1)",
					provider: 'a,"b"',
					model: "@cmd",
				}),
			]),
		)[1];
		expect(body?.slice(0, 3)).toEqual(["'=SUM(A1)", 'a,"b"', "'@cmd"]);
		expect(summaryCsv([usageRow({ provider: 'a,"b"' })])).toContain(
			'"a,""b"""',
		);
	});

	it("keeps a cost to six places, so a floating sum doesn't print as 0.30000000000000004", () => {
		const text = summaryCsv([
			usageRow({ notionalCost: 0.1 }),
			usageRow({ day: "2026-09-02", notionalCost: 0.2 }),
		]);
		const [, line, total] = parseCsv(text);
		const at = SUMMARY_COLUMNS.indexOf("notional_cost_usd");
		expect(line?.[at]).toBe("0.300000");
		expect(total?.[at]).toBe("0.300000");
	});

	it("has a TOTAL line of zeros for no rows", () => {
		expect(summaryCsv([]).split("\r\n")).toEqual([
			"source,provider,model,responses,input_tokens,output_tokens,cache_read_tokens,cache_write_tokens,reasoning_tokens,notional_cost_usd,unpriced_tokens",
			"TOTAL,,,0,0,0,0,0,0,0.000000,0",
			"",
		]);
	});

	it("has a TOTAL line equal to every column of the detail file summed, and lines that add up to it", () => {
		const rows: UsageRow[] = [];
		const models = [
			["claude", "anthropic", "opus"],
			["claude", "anthropic", "sonnet"],
			["codex", "openai", "gpt"],
			// A cost that sits on a half-micro: the detail file prints each day's 0.000010, so the
			// summary must add 0.000010s, not round the float sum up to 0.000011 a day.
			["codex", "openai", "half"],
		] as const;
		let n = 1;
		for (const day of ["2026-09-01", "2026-09-02", "2026-09-03"]) {
			for (const [source, provider, model] of models) {
				rows.push(
					usageRow({
						day,
						source,
						provider,
						model,
						responses: n,
						input: n * 3,
						output: n * 5,
						cacheRead: n * 7,
						cacheWrite: n * 11,
						reasoning: n * 13,
						notionalCost: model === "half" ? 35 * 3e-7 : n / 7,
					}),
				);
				n++;
			}
		}
		const detail = parseCsv(usageCsv(rows)).slice(1);
		const summary = parseCsv(summaryCsv(rows)).slice(1);
		const total = summary.at(-1);
		const lines = summary.slice(0, -1);
		expect(lines).toHaveLength(models.length);
		expect(total).toHaveLength(SUMMARY_COLUMNS.length);
		const numeric = SUMMARY_COLUMNS.slice(3);
		for (const name of numeric) {
			const sum = (list: string[][], at: number) =>
				list.reduce((acc, line) => acc + Number(line[at]), 0);
			const fromDetail = sum(detail, COLUMNS.indexOf(name));
			const at = SUMMARY_COLUMNS.indexOf(name);
			expect(Number(total?.[at])).toBeCloseTo(fromDetail, 9);
			expect(sum(lines, at)).toBeCloseTo(fromDetail, 9);
		}
		expect(total?.[SUMMARY_COLUMNS.indexOf("responses")]).toBe(
			String((n * (n - 1)) / 2),
		);
	});
});

describe("usageCsv, unchanged by the summary", () => {
	it("still writes the daily detail exactly as before", () => {
		expect(
			usageCsv([
				usageRow({ responses: 2, input: 3, notionalCost: 0.1 + 0.2 }),
				usageRow({ day: "2026-09-02", model: "a,b" }),
			]),
		).toBe(
			"date,source,provider,model,responses,input_tokens,output_tokens,cache_read_tokens,cache_write_tokens,reasoning_tokens,notional_cost_usd,unpriced_tokens\r\n" +
				"2026-09-01,claude,anthropic,claude-sonnet-4-5,2,3,0,0,0,0,0.300000,0\r\n" +
				'2026-09-02,claude,anthropic,"a,b",1,0,0,0,0,0,0.000000,0\r\n',
		);
	});
});

describe("summaryFilename", () => {
	const day = (name: string) => ({ day: name }) as DayBucket;

	it("is the detail file's name with -by-model before .csv, for a fixed window", () => {
		expect(
			summaryFilename(
				csvFilename("30d", [day("2026-08-03"), day("2026-09-01")]),
			),
		).toBe("my-usage-30d-2026-08-03-to-2026-09-01-by-model.csv");
	});

	it("keeps a custom range's name", () => {
		expect(
			summaryFilename(
				csvFilename({ from: "2026-03-01", to: "2026-03-10" }, [
					day("2026-03-01"),
					day("2026-03-10"),
				]),
			),
		).toBe("my-usage-custom-2026-03-01-to-2026-03-10-by-model.csv");
	});

	it("keeps a chosen source's name", () => {
		expect(
			summaryFilename(
				csvFilename("7d", [day("2026-08-26"), day("2026-09-01")], "claude"),
			),
		).toBe("my-usage-7d-claude-2026-08-26-to-2026-09-01-by-model.csv");
	});
});

const folder = (over: Partial<ProjectTotals> = {}): ProjectTotals => ({
	project: "/home/me/code/app",
	responses: 1,
	tokens: 10,
	notionalCost: 1,
	...over,
});

describe("projectsCsv", () => {
	it("starts with the header: project, path, responses, tokens, notional cost", () => {
		expect(parseCsv(projectsCsv([folder()]))[0]).toEqual([
			"project",
			"path",
			"responses",
			"tokens",
			"notional_cost_usd",
		]);
	});

	it("writes one CRLF-terminated line per folder, costliest first, then a TOTAL line", () => {
		const text = projectsCsv([
			folder({
				project: "/home/me/code/small",
				responses: 2,
				tokens: 30,
				notionalCost: 0.25,
			}),
			folder({
				project: "/home/me/code/big",
				responses: 3,
				tokens: 400,
				notionalCost: 1.5,
			}),
		]);
		expect(text.split("\r\n")).toEqual([
			"project,path,responses,tokens,notional_cost_usd",
			"code/big,/home/me/code/big,3,400,1.500000",
			"code/small,/home/me/code/small,2,30,0.250000",
			"TOTAL,,5,430,1.750000",
			"",
		]);
	});

	it("gives two folders with one label two lines, not the table's merged one", () => {
		const records = parseCsv(
			projectsCsv([
				folder({ project: "/x/code/app", notionalCost: 2 }),
				folder({ project: "/y/code/app", notionalCost: 1 }),
			]),
		);
		expect(records.slice(1, 3)).toEqual([
			["code/app", "/x/code/app", "1", "10", "2.000000"],
			["code/app", "/y/code/app", "1", "10", "1.000000"],
		]);
	});

	it("labels a Claude Code worktree by its repository, as the table does, keeping its full path", () => {
		const path = "/home/me/code/app/.claude/worktrees/feature";
		expect(parseCsv(projectsCsv([folder({ project: path })]))[1]).toEqual([
			"code/app",
			path,
			"1",
			"10",
			"1.000000",
		]);
	});

	it("guards a folder whose name would start a formula, and quotes its comma", () => {
		const text = projectsCsv([folder({ project: "/=sum,a" })]);
		expect(text.split("\r\n")[1]).toBe(`"'=sum,a",/=sum,a,1,10,1.000000`);
		expect(parseCsv(text)[1]).toEqual([
			"'=sum,a",
			"/=sum,a",
			"1",
			"10",
			"1.000000",
		]);
	});

	it("guards a path that itself leads with a formula character", () => {
		expect(parseCsv(projectsCsv([folder({ project: "=cmd" })]))[1]).toEqual([
			"'=cmd",
			"'=cmd",
			"1",
			"10",
			"1.000000",
		]);
	});

	it("breaks a cost tie by tokens, then label, then path, whatever the input order", () => {
		const tied = [
			folder({ project: "/b/code/a", tokens: 5 }),
			folder({ project: "/a/code/b", tokens: 5 }),
			folder({ project: "/z/code/a", tokens: 9 }),
			folder({ project: "/a/code/a", tokens: 5 }),
		];
		const paths = (rows: ProjectTotals[]) =>
			parseCsv(projectsCsv(rows))
				.slice(1, -1)
				.map((r) => r[1]);
		const expected = ["/z/code/a", "/a/code/a", "/b/code/a", "/a/code/b"];
		expect(paths(tied)).toEqual(expected);
		expect(paths([...tied].reverse())).toEqual(expected);
	});

	it("files usage with no folder under the label the Projects table shows for it", () => {
		const records = parseCsv(
			projectsCsv([folder({ project: "unknown", notionalCost: 3 })]),
		);
		expect(records[1]?.[0]).toBe("unknown");
		expect(records[1]?.[1]).toBe("unknown");
	});

	it("adds the lines' costs, as printed, up to the TOTAL's six places", () => {
		const records = parseCsv(
			projectsCsv([
				folder({ project: "/a/x/one", notionalCost: 0.1234564 }),
				folder({ project: "/a/x/two", notionalCost: 0.1234564 }),
				folder({ project: "/a/x/three", notionalCost: 0.0000005 }),
			]),
		);
		const costs = records.slice(1, -1).map((r) => Number(r[4]));
		const printed = costs.reduce((n, c) => n + Math.round(c * 1e6), 0);
		expect(records.at(-1)?.[4]).toBe((printed / 1e6).toFixed(6));
		expect(records.at(-1)?.[4]).toBe("0.246913");
	});

	it("is the header and a zero TOTAL for a window with no folders", () => {
		expect(projectsCsv([]).split("\r\n")).toEqual([
			"project,path,responses,tokens,notional_cost_usd",
			"TOTAL,,0,0,0.000000",
			"",
		]);
	});
});

describe("projectsFilename", () => {
	const day = (name: string) => ({ day: name }) as DayBucket;

	it("is the detail file's name with -by-project before .csv", () => {
		expect(
			projectsFilename(
				csvFilename("30d", [day("2026-08-03"), day("2026-09-01")]),
			),
		).toBe("my-usage-30d-2026-08-03-to-2026-09-01-by-project.csv");
	});

	it("keeps a chosen source's name", () => {
		expect(
			projectsFilename(
				csvFilename("7d", [day("2026-08-26"), day("2026-09-01")], "claude"),
			),
		).toBe("my-usage-7d-claude-2026-08-26-to-2026-09-01-by-project.csv");
	});
});
