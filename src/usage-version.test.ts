// The change check behind live refresh (myusage-gow.28): the newest usage timestamp per source
// and how many databases could not be read (myusage-8z8), and whether two such readings differ. Plain values in, plain values out - the page compares
// the reading it polls against the one it last loaded, and refetches the full payload only when
// they differ.
import { describe, expect, it } from "vitest";
import {
	newestBySource,
	type UsageVersion,
	versionChanged,
} from "./usage-version.js";

const at = (source: string, timestamp: Date) => ({ source, timestamp });

describe("newestBySource", () => {
	it("is empty when there is no usage at all", () => {
		expect(newestBySource([])).toEqual({});
	});

	it("names each source's latest response time as an ISO timestamp", () => {
		expect(
			newestBySource([
				at("claude", new Date("2026-03-15T10:00:00.000Z")),
				at("opencode", new Date("2026-03-14T08:30:00.000Z")),
			]),
		).toEqual({
			claude: "2026-03-15T10:00:00.000Z",
			opencode: "2026-03-14T08:30:00.000Z",
		});
	});

	it("keeps the newest of a source's rows, whatever order they arrive in", () => {
		const early = new Date("2026-03-15T09:00:00.000Z");
		const late = new Date("2026-03-15T11:00:00.000Z");
		const middle = new Date("2026-03-15T10:00:00.000Z");
		expect(
			newestBySource([
				at("claude", middle),
				at("claude", late),
				at("claude", early),
			]),
		).toEqual({
			claude: late.toISOString(),
		});
		expect(newestBySource([at("claude", early), at("claude", middle)])).toEqual(
			{
				claude: middle.toISOString(),
			},
		);
	});

	it("tracks each source on its own: one source's newer row does not move another's", () => {
		expect(
			newestBySource([
				at("claude", new Date("2026-03-15T12:00:00.000Z")),
				at("codex", new Date("2026-03-01T12:00:00.000Z")),
				at("codex", new Date("2026-02-01T12:00:00.000Z")),
			]),
		).toEqual({
			claude: "2026-03-15T12:00:00.000Z",
			codex: "2026-03-01T12:00:00.000Z",
		});
	});
});

describe("versionChanged", () => {
	const newest = {
		claude: "2026-03-15T10:00:00.000Z",
		codex: "2026-03-14T10:00:00.000Z",
	};
	const base: UsageVersion = { newest, skipped: 0, total: 2 };
	const withNewest = (changed: Record<string, string>): UsageVersion => ({
		...base,
		newest: changed,
	});

	it("is false for the same reading, however its keys are ordered", () => {
		expect(versionChanged(base, { ...base, newest: { ...newest } })).toBe(
			false,
		);
		expect(
			versionChanged(
				base,
				withNewest({
					codex: "2026-03-14T10:00:00.000Z",
					claude: "2026-03-15T10:00:00.000Z",
				}),
			),
		).toBe(false);
		const none: UsageVersion = { newest: {}, skipped: 0, total: 0 };
		expect(versionChanged(none, { ...none, newest: {} })).toBe(false);
	});

	it("is true when one source has newer usage", () => {
		expect(
			versionChanged(
				base,
				withNewest({ ...newest, claude: "2026-03-15T10:00:01.000Z" }),
			),
		).toBe(true);
	});

	it("is true when a source appears for the first time", () => {
		expect(
			versionChanged(
				base,
				withNewest({ ...newest, opencode: "2026-03-15T11:00:00.000Z" }),
			),
		).toBe(true);
		expect(versionChanged({ ...base, newest: {} }, base)).toBe(true);
	});

	it("is true when a source is gone", () => {
		expect(
			versionChanged(
				base,
				withNewest({ claude: "2026-03-15T10:00:00.000Z" }),
			),
		).toBe(true);
		expect(versionChanged(base, withNewest({}))).toBe(true);
	});

	it("is true when a source swaps for another with the same count of sources", () => {
		expect(
			versionChanged(
				withNewest({ claude: "2026-03-15T10:00:00.000Z" }),
				withNewest({ codex: "2026-03-15T10:00:00.000Z" }),
			),
		).toBe(true);
	});

	it("is true when a database starts failing or reads again, though no source has newer usage", () => {
		expect(versionChanged(base, { ...base, skipped: 1 })).toBe(true);
		expect(versionChanged({ ...base, skipped: 1 }, base)).toBe(true);
	});

	it("is true when the count of databases changes, though no source has newer usage", () => {
		expect(versionChanged(base, { ...base, total: 3 })).toBe(true);
		expect(versionChanged(base, { ...base, total: 0 })).toBe(true);
	});
});
