import { describe, expect, it } from "vitest";
import { LATENCY_SORT_PARAM } from "./latency";
import { PROJECT_SORT_PARAM } from "./projects";
import { SESSION_SORT_PARAM } from "./sessions";
import { SKILL_SORT_PARAM } from "./skillGroups";
import {
	nextSort,
	sameSort,
	sortedBy,
	sortParam,
	type TableSort,
} from "./tableSort";

type Key = "name" | "size" | "age";

describe("nextSort", () => {
	it("sorts largest first on the first press of a column", () => {
		expect(nextSort<Key>(null, "size")).toEqual({
			key: "size",
			direction: "desc",
		});
	});

	it("runs a column the way its first direction says, on the first press", () => {
		expect(nextSort<Key>(null, "name", "asc")).toEqual({
			key: "name",
			direction: "asc",
		});
		expect(nextSort<Key>(null, "age", "desc")).toEqual({
			key: "age",
			direction: "desc",
		});
	});

	it("reverses on the next press of the same column, whichever way it first ran", () => {
		const desc: TableSort<Key> = { key: "size", direction: "desc" };
		const asc: TableSort<Key> = { key: "size", direction: "asc" };
		expect(nextSort(desc, "size")).toEqual(asc);
		expect(nextSort(asc, "size")).toEqual(desc);
		expect(nextSort(nextSort<Key>(null, "name", "asc"), "name", "asc")).toEqual(
			{ key: "name", direction: "desc" },
		);
		expect(nextSort({ key: "name", direction: "desc" }, "name", "asc")).toEqual(
			{ key: "name", direction: "asc" },
		);
	});

	it("starts another column over at its own first direction", () => {
		expect(nextSort({ key: "size", direction: "asc" }, "name", "asc")).toEqual({
			key: "name",
			direction: "asc",
		});
		expect(nextSort({ key: "name", direction: "asc" }, "size")).toEqual({
			key: "size",
			direction: "desc",
		});
		// Coming back to a column that was reversed starts it over, not on its second direction.
		const reversed = nextSort(nextSort<Key>(null, "size"), "size");
		expect(nextSort(nextSort(reversed, "age"), "size")).toEqual({
			key: "size",
			direction: "desc",
		});
	});

	it("does not change the sort it was given", () => {
		const current: TableSort<Key> = { key: "size", direction: "desc" };
		nextSort(current, "size");
		expect(current).toEqual({ key: "size", direction: "desc" });
	});
});

interface Item {
	id: string;
	name: string;
	size: number;
	age: number;
}

const item = (id: string, name: string, size: number, age: number): Item => ({
	id,
	name,
	size,
	age,
});

const VALUES = {
	name: (row: Item) => row.name,
	size: (row: Item) => row.size,
	age: (row: Item) => row.age,
};

const ids = (rows: Item[]) => rows.map((row) => row.id);

// In the table's default order: a to e. Each column ranks them differently.
const DEFAULT: Item[] = [
	item("a", "mango", 30, 4),
	item("b", "apple", 10, 9),
	item("c", "Cherry", 30, 1),
	item("d", "banana", 20, 9),
	item("e", "apple2", 20, 4),
];

describe("sortedBy", () => {
	it("keeps the default order, as a copy, when there is no sort", () => {
		const out = sortedBy(DEFAULT, null, VALUES);
		expect(ids(out)).toEqual(["a", "b", "c", "d", "e"]);
		expect(out).not.toBe(DEFAULT);
	});

	it("sorts a number column by size, in either direction", () => {
		expect(
			ids(sortedBy(DEFAULT, { key: "size", direction: "desc" }, VALUES)),
		).toEqual(["a", "c", "d", "e", "b"]);
		expect(
			ids(sortedBy(DEFAULT, { key: "size", direction: "asc" }, VALUES)),
		).toEqual(["b", "d", "e", "a", "c"]);
	});

	it("compares numbers as numbers, not as text", () => {
		const rows = [item("a", "x", 9, 0), item("b", "x", 10, 0)];
		expect(
			ids(sortedBy(rows, { key: "size", direction: "desc" }, VALUES)),
		).toEqual(["b", "a"]);
	});

	it("sorts a text column A to Z, ignoring case, and Z to A when reversed", () => {
		expect(
			ids(sortedBy(DEFAULT, { key: "name", direction: "asc" }, VALUES)),
		).toEqual(["b", "e", "d", "c", "a"]);
		expect(
			ids(sortedBy(DEFAULT, { key: "name", direction: "desc" }, VALUES)),
		).toEqual(["a", "c", "d", "e", "b"]);
	});

	it("keeps rows that tie in the default order, whichever way the column runs", () => {
		// size ties: a and c at 30, d and e at 20. age ties: b and d at 9, a and e at 4.
		const desc = sortedBy(DEFAULT, { key: "size", direction: "desc" }, VALUES);
		const asc = sortedBy(DEFAULT, { key: "size", direction: "asc" }, VALUES);
		expect(ids(desc).indexOf("a")).toBeLessThan(ids(desc).indexOf("c"));
		expect(ids(desc).indexOf("d")).toBeLessThan(ids(desc).indexOf("e"));
		expect(ids(asc).indexOf("a")).toBeLessThan(ids(asc).indexOf("c"));
		expect(ids(asc).indexOf("d")).toBeLessThan(ids(asc).indexOf("e"));
		expect(
			ids(sortedBy(DEFAULT, { key: "age", direction: "desc" }, VALUES)),
		).toEqual(["b", "d", "a", "e", "c"]);
		expect(
			ids(sortedBy(DEFAULT, { key: "age", direction: "asc" }, VALUES)),
		).toEqual(["c", "a", "e", "b", "d"]);
	});

	it("keeps every row, once, with its own figures, and leaves the input alone", () => {
		const before = structuredClone(DEFAULT);
		for (const key of ["name", "size", "age"] as const) {
			for (const direction of ["asc", "desc"] as const) {
				const out = sortedBy(DEFAULT, { key, direction }, VALUES);
				expect([...out].sort((x, y) => x.id.localeCompare(y.id))).toEqual(
					before,
				);
			}
		}
		expect(DEFAULT).toEqual(before);
	});
});

// A table's sort in the address (myusage-gow.74): `<param>=<column>.<asc|desc>`.
describe("sortParam", () => {
	const KEYS: readonly Key[] = ["name", "size", "age"];
	const { read, write } = sortParam("things", KEYS);

	it("reads a column and a direction", () => {
		expect(read("?things=size.desc")).toEqual({
			key: "size",
			direction: "desc",
		});
		expect(read("?window=7d&things=name.asc&x=1")).toEqual({
			key: "name",
			direction: "asc",
		});
	});

	it("reads no sort for a parameter that is missing, empty or not a column and a direction", () => {
		for (const search of [
			"",
			"?window=7d",
			"?things=",
			"?things=size",
			"?things=size.",
			"?things=.desc",
			"?things=bogus.desc",
			"?things=size.up",
			"?things=size.DESC",
			"?things=Size.desc",
			"?things=size.desc.asc",
			"?things=constructor.desc",
			"?things=size.constructor",
			"?other=size.desc",
		]) {
			expect(read(search)).toBeNull();
		}
	});

	it("writes the sort, keeping every other parameter as it was", () => {
		expect(write("", { key: "age", direction: "asc" })).toBe("?things=age.asc");
		expect(
			write("?window=7d&source=claude", { key: "size", direction: "desc" }),
		).toBe("?window=7d&source=claude&things=size.desc");
		expect(
			write("?window=7d&things=size.desc&keep=1", {
				key: "name",
				direction: "asc",
			}),
		).toBe("?window=7d&things=name.asc&keep=1");
	});

	it("writes nothing for the default order, and keeps the other parameters", () => {
		expect(write("?things=size.desc", null)).toBe("");
		expect(write("", null)).toBe("");
		expect(write("?window=7d&things=size.desc&keep=1", null)).toBe(
			"?window=7d&keep=1",
		);
	});

	it("keeps the sorts of two tables apart", () => {
		const other = sortParam("others", KEYS);
		const both = other.write(
			write("?window=7d", { key: "size", direction: "desc" }),
			{ key: "age", direction: "asc" },
		);
		expect(both).toBe("?window=7d&things=size.desc&others=age.asc");
		expect(read(both)).toEqual({ key: "size", direction: "desc" });
		expect(other.read(both)).toEqual({ key: "age", direction: "asc" });
		expect(write(both, null)).toBe("?window=7d&others=age.asc");
	});
});

describe("sameSort", () => {
	it("is true for two defaults and for the same column running the same way", () => {
		expect(sameSort(null, null)).toBe(true);
		expect(
			sameSort({ key: "a", direction: "asc" }, { key: "a", direction: "asc" }),
		).toBe(true);
	});

	it("is false for another column, another direction, or a sort against the default", () => {
		expect(
			sameSort({ key: "a", direction: "asc" }, { key: "b", direction: "asc" }),
		).toBe(false);
		expect(
			sameSort({ key: "a", direction: "asc" }, { key: "a", direction: "desc" }),
		).toBe(false);
		expect(sameSort(null, { key: "a", direction: "asc" })).toBe(false);
		expect(sameSort({ key: "a", direction: "asc" }, null)).toBe(false);
	});
});

// Each table's own parameter and its own columns.
describe.each([
	[
		"projects",
		PROJECT_SORT_PARAM,
		["label", "responses", "tokens", "notionalCost"],
	],
	[
		"sessions",
		SESSION_SORT_PARAM,
		["start", "source", "project", "responses", "tokens", "notionalCost"],
	],
	[
		"skills",
		SKILL_SORT_PARAM,
		["skill", "invocations", "responses", "notionalCost"],
	],
	["latency", LATENCY_SORT_PARAM, ["model", "responses", "p50", "p95", "p99"]],
] as const)("the %s table's sort in the address", (param, table, columns) => {
	const read = table.read as (search: string) => TableSort<string> | null;
	const write = table.write as (
		search: string,
		sort: TableSort<string> | null,
	) => string;

	it.each(
		columns.flatMap((key) => [
			[key, "asc"],
			[key, "desc"],
		]),
	)("round-trips %s.%s through the address", (key, direction) => {
		const sort = { key, direction } as TableSort<string>;
		expect(write("?window=7d", sort)).toBe(
			`?window=7d&${param}=${key}.${direction}`,
		);
		expect(read(`?${param}=${key}.${direction}`)).toEqual(sort);
		expect(write(`?${param}=${key}.${direction}`, null)).toBe("");
	});

	it("reads no sort for a column the table does not have, or a direction it does not know", () => {
		expect(read(`?${param}=bogus.desc`)).toBeNull();
		expect(read(`?${param}=${columns[0]}.up`)).toBeNull();
		expect(read(`?${param}=`)).toBeNull();
		expect(read("")).toBeNull();
	});

	it("does not read another table's parameter", () => {
		const others = ["projects", "sessions", "skills", "latency"].filter(
			(name) => name !== param,
		);
		for (const other of others) {
			expect(read(`?${other}=${columns[0]}.asc`)).toBeNull();
		}
	});
});
