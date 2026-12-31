// How far back each source's files reach (myusage-gow.72): plain values in, plain values out. The
// server turns what it holds of each source into one local day (`oldestDays`); the page compares
// those days with the first day of the window on show and of the one it is compared with
// (`coverageNote`, `startsBeforeCoverage`).
import { describe, expect, it } from "vitest";
import {
	coverageNote,
	localDay,
	oldestDays,
	startsBeforeCoverage,
} from "./usage-coverage.js";
import type { DayBucket, SourceTotals } from "./usage-payload.js";

describe("localDay", () => {
	it("is the local calendar day, zero-padded", () => {
		expect(localDay(new Date(2026, 0, 5, 0, 0, 1))).toBe("2026-01-05");
		expect(localDay(new Date(2026, 11, 14, 23, 59, 59))).toBe("2026-12-14");
	});
});

describe("oldestDays", () => {
	it("is the local day of the earliest time of each source, whatever order they come in", () => {
		expect(
			oldestDays([
				{ source: "claude", at: new Date(2026, 11, 20, 10) },
				{ source: "codex", at: new Date(2026, 8, 7, 23) },
				{ source: "claude", at: new Date(2026, 11, 14, 15) },
				{ source: "claude", at: new Date(2026, 11, 25, 9) },
			]),
		).toEqual({ claude: "2026-12-14", codex: "2026-09-07" });
	});

	it("is empty when there is nothing, so a source with no file is absent", () => {
		expect(oldestDays([])).toEqual({});
	});

	it("takes a source named like an Object.prototype member as just a source", () => {
		const days = oldestDays([
			{ source: "constructor", at: new Date(2026, 11, 14, 15) },
		]);
		expect(Object.keys(days)).toEqual(["constructor"]);
		expect(days.constructor).toBe("2026-12-14");
	});
});

/** `count` consecutive days ending on `last`, each with a response from every source named. */
function daysEnding(
	last: string,
	count: number,
	sources: string[],
	skipSources: string[] = [],
): DayBucket[] {
	const end = Date.UTC(
		Number(last.slice(0, 4)),
		Number(last.slice(5, 7)) - 1,
		Number(last.slice(8, 10)),
	);
	const totals: SourceTotals = { notionalCost: 1, tokens: 1, responses: 1 };
	return Array.from({ length: count }, (_, i) => ({
		day: new Date(end - (count - 1 - i) * 86_400_000)
			.toISOString()
			.slice(0, 10),
		byModel: {},
		bySource: Object.fromEntries(
			sources.filter((s) => !skipSources.includes(s)).map((s) => [s, totals]),
		),
		notionalCost: 1,
		tokens: 1,
		responses: 1,
		tokenBuckets: {
			input: 1,
			output: 0,
			reasoning: 0,
			cacheRead: 0,
			cacheWrite: 0,
		},
	}));
}

const OLDEST = { claude: "2026-12-14", codex: "2026-09-07" };
const CLAUDE_SAYS =
	"Claude Code session files on this machine go back to 2026-12-14.";
const CODEX_SAYS = "Codex session files on this machine go back to 2026-09-07.";

describe("coverageNote", () => {
	it("names the source and the day when the previous window starts before it, and says what that means", () => {
		// 30 days ending 2026-12-30 start on 12-01, the 30 before them on 11-01: both before 12-14.
		expect(
			coverageNote(OLDEST, daysEnding("2026-12-30", 30, ["claude", "codex"])),
		).toBe(
			`${CLAUDE_SAYS} Earlier days can be missing its usage, so totals and comparisons that reach past it are incomplete.`,
		);
	});

	it("names both sources, in the page's order, with 'their' and 'them'", () => {
		expect(
			coverageNote(
				// Keys in the opposite order to the page's.
				{ codex: "2026-09-07", claude: "2026-12-14" },
				daysEnding("2026-12-30", 90, ["codex", "claude"]),
			),
		).toBe(
			`${CLAUDE_SAYS} ${CODEX_SAYS} Earlier days can be missing their usage, so totals and comparisons that reach past them are incomplete.`,
		);
	});

	it("is null when the window and the one it is compared with start on or after every day", () => {
		// 7 days end 12-30 and start 12-24; the previous 7 start on 12-17.
		const week = daysEnding("2026-12-30", 7, ["claude", "codex"]);
		expect(coverageNote(OLDEST, week)).toBeNull();
		// The previous window starting on the oldest day itself reaches nothing earlier.
		expect(coverageNote({ claude: "2026-12-17" }, week)).toBeNull();
		// One day later and its first day is not covered.
		expect(coverageNote({ claude: "2026-12-18" }, week)).not.toBeNull();
	});

	it("measures the comparison from one window length before the window's own first day", () => {
		// 3 days ending 12-30 start 12-28, the 3 before them 12-25: only the comparison reaches 12-26.
		const three = daysEnding("2026-12-30", 3, ["claude"]);
		expect(coverageNote({ claude: "2026-12-25" }, three)).toBeNull();
		expect(coverageNote({ claude: "2026-12-26" }, three)).not.toBeNull();
		expect(coverageNote({ claude: "2026-12-29" }, three)).not.toBeNull();
	});

	it("counts back across months, years and a daylight-saving change in calendar days", () => {
		// 30 days ending 2026-03-31 start 03-02; the 30 before them start 01-31 (28 days in February).
		const march = daysEnding("2026-03-31", 30, ["claude"]);
		expect(march[0]?.day).toBe("2026-03-02");
		expect(coverageNote({ claude: "2026-01-31" }, march)).toBeNull();
		expect(coverageNote({ claude: "2026-02-01" }, march)).not.toBeNull();
		// Across New Year: 7 days ending 2026-01-03 start 12-28, the 7 before them 12-21.
		const newYear = daysEnding("2026-01-03", 7, ["claude"]);
		expect(coverageNote({ claude: "2025-12-21" }, newYear)).toBeNull();
		expect(coverageNote({ claude: "2025-12-22" }, newYear)).not.toBeNull();
	});

	it("leaves out a source with no usage on show, and one with no oldest day", () => {
		const days = daysEnding("2026-12-30", 30, ["claude", "codex"], ["codex"]);
		// Codex's files start late, but nothing of Codex is on show: no note about it.
		expect(
			coverageNote({ claude: "2026-11-01", codex: "2026-12-29" }, days),
		).toBeNull();
		// A source on show that the payload gives no oldest day for (no file) is not named.
		expect(coverageNote({ codex: "2026-12-29" }, days)).toBeNull();
	});

	it("does not read a source named like an Object.prototype member as having an oldest day", () => {
		const days = daysEnding("2026-12-30", 30, ["constructor"]);
		expect(coverageNote({}, days)).toBeNull();
		expect(startsBeforeCoverage({}, days)).toBe(false);
		expect(coverageNote({ constructor: "2026-12-14" }, days)).toContain(
			"constructor session files on this machine go back to 2026-12-14.",
		);
	});

	it("is null for a window with no days", () => {
		expect(coverageNote(OLDEST, [])).toBeNull();
	});

	it("says opencode's day as its database's, not as session files", () => {
		expect(
			coverageNote(
				{ opencode: "2026-12-14" },
				daysEnding("2026-12-30", 30, ["opencode"]),
			),
		).toBe(
			"opencode's database on this machine goes back to 2026-12-14. Earlier days can be missing its usage, so totals and comparisons that reach past it are incomplete.",
		);
	});

	it("names a source this page has no name for as it is", () => {
		expect(
			coverageNote(
				{ newtool: "2026-12-14" },
				daysEnding("2026-12-30", 30, ["newtool"]),
			),
		).toBe(
			"newtool session files on this machine go back to 2026-12-14. Earlier days can be missing its usage, so totals and comparisons that reach past it are incomplete.",
		);
	});
});

describe("startsBeforeCoverage", () => {
	it("is true when the window's own first day is before a shown source's oldest day", () => {
		const month = daysEnding("2026-12-30", 30, ["claude", "codex"]);
		expect(startsBeforeCoverage(OLDEST, month)).toBe(true);
		expect(startsBeforeCoverage({ claude: "2026-12-02" }, month)).toBe(true);
	});

	it("is false when the first day is on or after every shown source's oldest day", () => {
		const month = daysEnding("2026-12-30", 30, ["claude", "codex"]);
		expect(startsBeforeCoverage({ claude: "2026-12-01" }, month)).toBe(false);
		expect(startsBeforeCoverage({ codex: "2026-09-07" }, month)).toBe(false);
		expect(startsBeforeCoverage({}, month)).toBe(false);
	});

	it("ignores a source with no usage on show", () => {
		const month = daysEnding("2026-12-30", 30, ["claude", "codex"], ["codex"]);
		expect(
			startsBeforeCoverage(
				{ claude: "2026-11-01", codex: "2026-12-29" },
				month,
			),
		).toBe(false);
	});

	it("is false for no days", () => {
		expect(startsBeforeCoverage(OLDEST, [])).toBe(false);
	});
});
