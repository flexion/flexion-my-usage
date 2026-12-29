import { describe, expect, it } from "vitest";
import type { ModelLatency } from "../../usage-payload";
import { nextLatencySort, sortModelLatency } from "./latency";
import { SORTABLE_MODELS, sortableLabel } from "./latency.fixtures.js";

const model = (name: string, over: Partial<ModelLatency>): ModelLatency => ({
	provider: "p",
	model: name,
	responses: 1,
	p50: 1,
	p95: 1,
	p99: 1,
	...over,
});

const RANKED = SORTABLE_MODELS;
const labelFor = sortableLabel;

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
});

describe("sortModelLatency", () => {
	it("keeps the order given, as a copy, when there is no sort", () => {
		const out = sortModelLatency(RANKED, null, labelFor);
		expect(order(out)).toEqual(["delta", "bravo", "charlie", "alpha"]);
		expect(out).not.toBe(RANKED);
	});

	it.each([
		// Model, by the label the table shows.
		["model", "asc", ["charlie", "bravo", "alpha", "delta"]],
		["model", "desc", ["delta", "alpha", "bravo", "charlie"]],
		// bravo and charlie tie on responses, so they stay in the given order.
		["responses", "desc", ["delta", "bravo", "charlie", "alpha"]],
		["responses", "asc", ["alpha", "bravo", "charlie", "delta"]],
		["p50", "desc", ["charlie", "delta", "bravo", "alpha"]],
		["p50", "asc", ["bravo", "alpha", "delta", "charlie"]],
		["p95", "desc", ["alpha", "bravo", "delta", "charlie"]],
		["p95", "asc", ["delta", "charlie", "bravo", "alpha"]],
		["p99", "desc", ["bravo", "alpha", "charlie", "delta"]],
		["p99", "asc", ["delta", "charlie", "alpha", "bravo"]],
	] as const)(
		"sorts by %s %s, ties staying in the given order",
		(key, direction, expected) => {
			expect(
				order(sortModelLatency(RANKED, { key, direction }, labelFor)),
			).toEqual(expected);
		},
	);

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
});
