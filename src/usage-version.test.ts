// The change check behind live refresh (myusage-gow.28): the newest usage timestamp per source,
// and whether two such readings differ. Plain values in, plain values out - the page compares
// the reading it polls against the one it last loaded, and refetches the full payload only when
// they differ.
import { describe, expect, it } from "vitest";
import {
	newestBySource,
	type UsageVersion,
	VERSION_PATH,
	versionChanged,
} from "./usage-version.js";

const at = (source: string, timestamp: Date) => ({ source, timestamp });

describe("VERSION_PATH", () => {
	it("is its own route, beside the data route, not a query on it", () => {
		expect(VERSION_PATH).toBe("/api/usage/version");
	});
});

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

	it("is a plain object, so a source named like an Object.prototype member is just a source", () => {
		const out = newestBySource([
			at("constructor", new Date("2026-03-15T12:00:00.000Z")),
		]);
		expect(Object.keys(out)).toEqual(["constructor"]);
		expect(out.constructor).toBe("2026-03-15T12:00:00.000Z");
	});
});

describe("versionChanged", () => {
	const base: UsageVersion = {
		claude: "2026-03-15T10:00:00.000Z",
		codex: "2026-03-14T10:00:00.000Z",
	};

	it("is false for the same reading, however its keys are ordered", () => {
		expect(versionChanged(base, { ...base })).toBe(false);
		expect(
			versionChanged(base, {
				codex: "2026-03-14T10:00:00.000Z",
				claude: "2026-03-15T10:00:00.000Z",
			}),
		).toBe(false);
		expect(versionChanged({}, {})).toBe(false);
	});

	it("is true when one source has newer usage", () => {
		expect(
			versionChanged(base, { ...base, claude: "2026-03-15T10:00:01.000Z" }),
		).toBe(true);
	});

	it("is true when a source appears for the first time", () => {
		expect(
			versionChanged(base, { ...base, opencode: "2026-03-15T11:00:00.000Z" }),
		).toBe(true);
		expect(versionChanged({}, base)).toBe(true);
	});

	it("is true when a source is gone", () => {
		expect(versionChanged(base, { claude: "2026-03-15T10:00:00.000Z" })).toBe(
			true,
		);
		expect(versionChanged(base, {})).toBe(true);
	});

	it("is true when a source swaps for another with the same count of sources", () => {
		expect(
			versionChanged(
				{ claude: "2026-03-15T10:00:00.000Z" },
				{ codex: "2026-03-15T10:00:00.000Z" },
			),
		).toBe(true);
	});
});
