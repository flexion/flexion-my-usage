import { describe, expect, it } from "vitest";
import type { ModelLatency } from "../../usage-payload";
import { nextLatencySort, sortModelLatency } from "./latency";

const model = (name: string, over: Partial<ModelLatency>): ModelLatency => ({
	provider: "p",
	model: name,
	responses: 1,
	p50: 1,
	p95: 1,
	p99: 1,
	...over,
});

// In the order the data route sends them, most timed responses first. Every column ranks them
// differently: bravo and charlie tie on responses, alpha and charlie on p95, bravo and delta on
// p50. The model with the fewest responses has the highest p95.
const RANKED: ModelLatency[] = [
	model("alpha", {
		responses: 100,
		p50: 500,
		p95: 1_000,
		p99: 1_500,
	}),
	model("bravo", { responses: 50, p50: 200, p95: 5_000, p99: 10_000 }),
	model("charlie", { responses: 50, p50: 900, p95: 1_000, p99: 2_000 }),
	model("delta", { responses: 10, p50: 200, p95: 9_000, p99: 9_500 }),
];

// What the table shows is the label, not the key: A to Z by label puts them charlie, bravo,
// delta, alpha, which is no order the keys or the figures give.
const LABELS: Record<string, string> = {
	"p/alpha": "Zulu",
	"p/bravo": "Bravo",
	"p/charlie": "alpha",
	"p/delta": "Delta",
};
const labelFor = (key: string) => LABELS[key] ?? key;

const order = (rows: ModelLatency[]) => rows.map((row) => row.model);

describe("nextLatencySort", () => {
	it.each([
		["model", "asc"],
		["responses", "desc"],
		["p50", "desc"],
		["p95", "desc"],
		["p99", "desc"],
	] as const)(
		"runs %s %s on the first press: A to Z for the model, largest first for figures",
		(key, direction) => {
			expect(nextLatencySort(null, key)).toEqual({ key, direction });
		},
	);

	it("reverses on the next press of the same column, and starts another over", () => {
		expect(nextLatencySort({ key: "p95", direction: "desc" }, "p95")).toEqual({
			key: "p95",
			direction: "asc",
		});
		expect(
			nextLatencySort({ key: "model", direction: "asc" }, "model"),
		).toEqual({ key: "model", direction: "desc" });
		expect(nextLatencySort({ key: "p95", direction: "asc" }, "model")).toEqual({
			key: "model",
			direction: "asc",
		});
		expect(nextLatencySort({ key: "model", direction: "desc" }, "p99")).toEqual(
			{ key: "p99", direction: "desc" },
		);
	});
});

describe("sortModelLatency", () => {
	it("keeps the order given, as a copy, when there is no sort", () => {
		const out = sortModelLatency(RANKED, null, labelFor);
		expect(order(out)).toEqual(["alpha", "bravo", "charlie", "delta"]);
		expect(out).not.toBe(RANKED);
	});

	it.each([
		// Model, by the label the table shows.
		["model", "asc", ["charlie", "bravo", "delta", "alpha"]],
		["model", "desc", ["alpha", "delta", "bravo", "charlie"]],
		// bravo and charlie tie on responses, so they stay in the given order.
		["responses", "desc", ["alpha", "bravo", "charlie", "delta"]],
		["responses", "asc", ["delta", "bravo", "charlie", "alpha"]],
		["p50", "desc", ["charlie", "alpha", "bravo", "delta"]],
		["p50", "asc", ["bravo", "delta", "alpha", "charlie"]],
		["p95", "desc", ["delta", "bravo", "alpha", "charlie"]],
		["p95", "asc", ["alpha", "charlie", "bravo", "delta"]],
		["p99", "desc", ["bravo", "delta", "charlie", "alpha"]],
		["p99", "asc", ["alpha", "charlie", "delta", "bravo"]],
	] as const)(
		"sorts by %s %s, ties staying in the given order",
		(key, direction, expected) => {
			expect(
				order(sortModelLatency(RANKED, { key, direction }, labelFor)),
			).toEqual(expected);
		},
	);

	it("puts the model with the fewest responses and the highest p95 first by p95, though it is last by default", () => {
		expect(order(RANKED).at(-1)).toBe("delta");
		expect(
			sortModelLatency(RANKED, { key: "p95", direction: "desc" }, labelFor)[0]
				?.model,
		).toBe("delta");
	});

	it("passes the model's provider/model key to labelFor, so two providers' models sort by their own labels", () => {
		const rows = [
			model("m", { provider: "x", responses: 2 }),
			model("m", { provider: "y", responses: 1 }),
		];
		const out = sortModelLatency(
			rows,
			{ key: "model", direction: "asc" },
			(key) => (key === "x/m" ? "B" : "A"),
		);
		expect(out.map((row) => row.provider)).toEqual(["y", "x"]);
	});

	it("returns the same models with the same figures, and leaves the rows given alone", () => {
		const before = structuredClone(RANKED);
		for (const key of ["model", "responses", "p50", "p95", "p99"] as const) {
			for (const direction of ["asc", "desc"] as const) {
				const out = sortModelLatency(RANKED, { key, direction }, labelFor);
				expect(order(out).sort()).toEqual([
					"alpha",
					"bravo",
					"charlie",
					"delta",
				]);
				for (const row of out) {
					expect(row).toEqual(before.find((b) => b.model === row.model));
				}
			}
		}
		expect(RANKED).toEqual(before);
	});

	it("sorts no models to none", () => {
		expect(
			sortModelLatency([], { key: "p50", direction: "asc" }, labelFor),
		).toEqual([]);
	});
});
