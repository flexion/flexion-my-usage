import { describe, expect, it } from "vitest";
import { ariaSortFor, nextSort, sortedBy, type TableSort } from "./tableSort";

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
	});

	it("goes back to the first direction after pressing another column and returning", () => {
		const a = nextSort<Key>(null, "size");
		const b = nextSort(nextSort(a, "size"), "age");
		expect(nextSort(b, "size")).toEqual({ key: "size", direction: "desc" });
	});

	it("does not change the sort it was given", () => {
		const current: TableSort<Key> = { key: "size", direction: "desc" };
		nextSort(current, "size");
		expect(current).toEqual({ key: "size", direction: "desc" });
	});
});

describe("ariaSortFor", () => {
	it("is unset while the table is in its default order", () => {
		expect(ariaSortFor<Key>(null, "size")).toBeUndefined();
	});

	it("names the direction on the sorted column only", () => {
		const sort: TableSort<Key> = { key: "size", direction: "desc" };
		expect(ariaSortFor(sort, "size")).toBe("descending");
		expect(ariaSortFor(sort, "name")).toBeUndefined();
		expect(ariaSortFor({ key: "name", direction: "asc" }, "name")).toBe(
			"ascending",
		);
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

	it("sorts nothing to nothing", () => {
		expect(sortedBy([], { key: "size", direction: "asc" }, VALUES)).toEqual([]);
	});
});
