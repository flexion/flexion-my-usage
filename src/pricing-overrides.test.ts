import { mkdir, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { describe, expect, it, vi } from "vitest";
import {
	failingFetch,
	fakeFetch,
	LITELLM_FIXTURE,
	usageRow,
	useTempCacheDirs,
} from "./pricing.fixtures.js";
import { FIRST_PARTY_FALLBACK_LABEL, price } from "./pricing.js";
import {
	OVERRIDES_FILE_NAME,
	parsePriceOverrides,
} from "./pricing-overrides.js";

const newCacheDir = useTempCacheDirs();

const M = 1_000_000;

/** Writes `body` (an object is serialized) as the overrides file of `cacheDir`. */
async function writeOverrides(cacheDir: string, body: unknown): Promise<void> {
	const text = typeof body === "string" ? body : JSON.stringify(body);
	await writeFile(join(cacheDir, OVERRIDES_FILE_NAME), text);
}

/** Prices `rows` against the fixture table plus an overrides file; returns rows and warnings. */
async function priceWithOverrides(
	rows: ReturnType<typeof usageRow>[],
	overrides: unknown,
) {
	const cacheDir = await newCacheDir();
	if (overrides !== undefined) await writeOverrides(cacheDir, overrides);
	const warn = vi.fn();
	const priced = await price(rows, {
		cacheDir,
		fetch: fakeFetch(LITELLM_FIXTURE),
		warn,
	});
	return { priced, warn };
}

const SONNET_KEY = "anthropic/claude-sonnet-4-5";

describe("price overrides: precedence", () => {
	it("an override wins over the table for every rate it gives, and the row is marked", async () => {
		const { priced, warn } = await priceWithOverrides(
			[
				usageRow({
					tokens: {
						input: M,
						output: M,
						cacheRead: M,
						cacheWrite: M,
					},
				}),
			],
			{
				[SONNET_KEY]: { input: 1, output: 2, cacheRead: 0.1, cacheWrite: 0.5 },
			},
		);
		// The table says 3 + 15 + 0.3 + 3.75; the override says 1 + 2 + 0.1 + 0.5.
		expect(priced[0]?.notionalCost).toBeCloseTo(3.6, 9);
		expect(priced[0]?.unpriced).toBe(false);
		expect(priced[0]?.overridden).toBe(true);
		expect(priced[0]?.priceLabel).toBeUndefined();
		expect(warn).not.toHaveBeenCalled();
	});

	it("leaves a row the file does not name on the table's rates, unmarked", async () => {
		const { priced } = await priceWithOverrides(
			[
				usageRow({ tokens: { input: M } }),
				usageRow({ model: "claude-opus-5", tokens: { input: M } }),
			],
			{ [SONNET_KEY]: { input: 1 } },
		);
		expect(priced[0]?.notionalCost).toBeCloseTo(1, 9);
		expect(priced[0]?.overridden).toBe(true);
		expect(priced[1]?.notionalCost).toBeCloseTo(5, 9);
		expect(priced[1]).not.toHaveProperty("overridden");
	});

	it("matches the provider as well as the model id: the same id under another provider is not overridden", async () => {
		const { priced } = await priceWithOverrides(
			[usageRow({ provider: "openai", model: "gpt-5", tokens: { input: M } })],
			{ "anthropic/gpt-5": { input: 99, output: 99 } },
		);
		expect(priced[0]?.notionalCost).toBeCloseTo(1.25, 9);
		expect(priced[0]).not.toHaveProperty("overridden");
	});

	it("keys a model id that itself contains a slash by splitting at the first slash", async () => {
		const { priced } = await priceWithOverrides(
			[
				usageRow({
					provider: "openrouter",
					model: "acme/new-model",
					tokens: { input: M, output: M },
				}),
			],
			{ "openrouter/acme/new-model": { input: 2, output: 4 } },
		);
		expect(priced[0]?.notionalCost).toBeCloseTo(6, 9);
		expect(priced[0]?.unpriced).toBe(false);
		expect(priced[0]?.overridden).toBe(true);
	});

	it("an override replaces the first-party fallback's label: the figure is the person's own", async () => {
		const row = usageRow({
			provider: "my-gateway",
			model: "claude-sonnet-4-5",
			tokens: { input: M },
		});
		const without = await priceWithOverrides([row], undefined);
		expect(without.priced[0]?.priceLabel).toBe(FIRST_PARTY_FALLBACK_LABEL);

		const { priced } = await priceWithOverrides([row], {
			"my-gateway/claude-sonnet-4-5": { input: 2.5, output: 10 },
		});
		expect(priced[0]?.notionalCost).toBeCloseTo(2.5, 9);
		expect(priced[0]?.overridden).toBe(true);
		expect(priced[0]?.priceLabel).toBeUndefined();
	});
});

describe("price overrides: models the table lacks", () => {
	it("prices an unpriced model from a complete override", async () => {
		const row = usageRow({
			provider: "example-gateway",
			model: "example-model",
			tokens: { input: M, output: M / 2, cacheRead: M, cacheWrite: M },
		});
		const before = await priceWithOverrides([row], undefined);
		expect(before.priced[0]?.unpriced).toBe(true);

		const { priced } = await priceWithOverrides([row], {
			"example-gateway/example-model": {
				input: 1,
				output: 4,
				cacheRead: 0.1,
				cacheWrite: 1.25,
			},
		});
		expect(priced[0]?.unpriced).toBe(false);
		expect(priced[0]?.overridden).toBe(true);
		expect(priced[0]?.notionalCost).toBeCloseTo(1 + 2 + 0.1 + 1.25, 9);
	});

	it("prices from the override alone when the price table could not be loaded", async () => {
		const cacheDir = await newCacheDir();
		await writeOverrides(cacheDir, {
			"example-gateway/example-model": { input: 1, output: 4 },
		});
		const [row] = await price(
			[
				usageRow({
					provider: "example-gateway",
					model: "example-model",
					tokens: { input: M },
				}),
			],
			{ cacheDir, fetch: failingFetch(), warn: () => {} },
		);
		expect(row?.notionalCost).toBeCloseTo(1, 9);
		expect(row?.overridden).toBe(true);
	});
});

describe("price overrides: a partial override", () => {
	it("merges with the table's rate for each field it leaves out", async () => {
		const { priced } = await priceWithOverrides(
			[
				usageRow({
					tokens: { input: M, output: M, cacheRead: M, cacheWrite: M },
				}),
			],
			{ [SONNET_KEY]: { output: 1 } },
		);
		// input 3 (table) + output 1 (override) + cache read 0.3 (table) + cache write 3.75 (table)
		expect(priced[0]?.notionalCost).toBeCloseTo(3 + 1 + 0.3 + 3.75, 9);
		expect(priced[0]?.overridden).toBe(true);
	});

	it("bills reasoning tokens at the overridden output rate when the table has no reasoning rate", async () => {
		const { priced } = await priceWithOverrides(
			[usageRow({ tokens: { reasoning: M } })],
			{ [SONNET_KEY]: { output: 1 } },
		);
		expect(priced[0]?.notionalCost).toBeCloseTo(1, 9);
	});

	it("keeps the table's dedicated reasoning rate, which the file cannot set", async () => {
		const table = {
			"claude-sonnet-4-5": {
				litellm_provider: "anthropic",
				input_cost_per_token: 0.000003,
				output_cost_per_token: 0.000015,
				output_cost_per_reasoning_token: 0.00002,
			},
		};
		const cacheDir = await newCacheDir();
		await writeOverrides(cacheDir, { [SONNET_KEY]: { output: 1 } });
		const [row] = await price([usageRow({ tokens: { reasoning: M } })], {
			cacheDir,
			fetch: fakeFetch(table),
			warn: () => {},
		});
		expect(row?.notionalCost).toBeCloseTo(20, 9);
	});

	it("adds a cache rate the table lacks to the table's input and output", async () => {
		const table = {
			"claude-sonnet-4-5": {
				litellm_provider: "anthropic",
				input_cost_per_token: 0.000003,
				output_cost_per_token: 0.000015,
			},
		};
		const cacheDir = await newCacheDir();
		await writeOverrides(cacheDir, { [SONNET_KEY]: { cacheRead: 0.3 } });
		const rows = [usageRow({ tokens: { input: M, cacheRead: M } })];
		const [row] = await price(rows, {
			cacheDir,
			fetch: fakeFetch(table),
			warn: () => {},
		});
		expect(row?.unpriced).toBe(false);
		expect(row?.notionalCost).toBeCloseTo(3.3, 9);
		expect(row?.overridden).toBe(true);
	});

	it("cannot price a model the table lacks without both input and output: the row stays unpriced and unmarked", async () => {
		const { priced } = await priceWithOverrides(
			[
				usageRow({
					provider: "example-gateway",
					model: "example-model",
					tokens: { input: M },
				}),
			],
			{ "example-gateway/example-model": { input: 1 } },
		);
		expect(priced[0]?.unpriced).toBe(true);
		expect(priced[0]?.notionalCost).toBe(0);
		expect(priced[0]).not.toHaveProperty("overridden");
	});

	it("leaves a bucket unpriced when neither the file nor the table has its rate", async () => {
		const table = {
			"claude-sonnet-4-5": {
				litellm_provider: "anthropic",
				input_cost_per_token: 0.000003,
				output_cost_per_token: 0.000015,
			},
		};
		const cacheDir = await newCacheDir();
		await writeOverrides(cacheDir, { [SONNET_KEY]: { input: 1 } });
		const [row] = await price([usageRow({ tokens: { cacheWrite: M } })], {
			cacheDir,
			fetch: fakeFetch(table),
			warn: () => {},
		});
		expect(row?.unpriced).toBe(true);
		expect(row).not.toHaveProperty("overridden");
	});
});

describe("price overrides: a bad file is reported and ignored", () => {
	const BAD: [string, unknown, string][] = [
		["is not JSON", "{ not json", "not valid JSON"],
		["is a JSON array", [], "must be a JSON object"],
		["is JSON null", "null", "must be a JSON object"],
		[
			"has an entry that is not an object",
			{ [SONNET_KEY]: 3 },
			`"${SONNET_KEY}" must be an object`,
		],
		[
			"has a key with no provider/model split",
			{ "claude-sonnet-4-5": { input: 1 } },
			'"claude-sonnet-4-5" is not a "provider/model" key',
		],
		[
			"has a key with an empty model",
			{ "anthropic/": { input: 1 } },
			'"anthropic/" is not a "provider/model" key',
		],
		[
			"has a key with an empty provider",
			{ "/claude-sonnet-4-5": { input: 1 } },
			'"/claude-sonnet-4-5" is not a "provider/model" key',
		],
		[
			"has an entry with no rates",
			{ [SONNET_KEY]: {} },
			`"${SONNET_KEY}" sets no rate`,
		],
		[
			"has an unknown field (a misspelled rate)",
			{ [SONNET_KEY]: { input: 1, cache_read: 1 } },
			`"${SONNET_KEY}" has an unknown field "cache_read"`,
		],
		[
			"has a rate that is not a number",
			{ [SONNET_KEY]: { input: "1" } },
			`"${SONNET_KEY}".input must be a number`,
		],
		[
			"has a negative rate",
			{ [SONNET_KEY]: { input: -1 } },
			`"${SONNET_KEY}".input must be a number`,
		],
		[
			"has a rate above a million dollars per million tokens",
			{ [SONNET_KEY]: { input: 1_000_001 } },
			`"${SONNET_KEY}".input must be a number`,
		],
	];

	it.each(BAD)(
		"a file that %s: one stderr line, whole file ignored",
		async (_name, body, reason) => {
			const good = { "anthropic/claude-opus-5": { input: 1, output: 1 } };
			const merged =
				typeof body === "object" && body !== null && !Array.isArray(body)
					? { ...good, ...body }
					: body;
			const { priced, warn } = await priceWithOverrides(
				[
					usageRow({ tokens: { input: M } }),
					usageRow({ model: "claude-opus-5", tokens: { input: M } }),
				],
				merged,
			);
			// Both rows on the table's rates: the valid entry beside the bad one is ignored too.
			expect(priced[0]?.notionalCost).toBeCloseTo(3, 9);
			expect(priced[1]?.notionalCost).toBeCloseTo(5, 9);
			for (const row of priced) expect(row).not.toHaveProperty("overridden");
			expect(warn).toHaveBeenCalledTimes(1);
			const message = warn.mock.calls[0]?.[0] as string;
			expect(message).toContain("my-usage:");
			expect(message).toContain(OVERRIDES_FILE_NAME);
			expect(message).toContain("ignoring");
			expect(message).toContain(reason);
		},
	);

	it("an empty file is reported like any other unparseable one", async () => {
		const { priced, warn } = await priceWithOverrides(
			[usageRow({ tokens: { input: M } })],
			"",
		);
		expect(priced[0]?.notionalCost).toBeCloseTo(3, 9);
		expect(warn).toHaveBeenCalledTimes(1);
	});

	it("an unreadable overrides file (a directory in its place) is reported and ignored", async () => {
		const cacheDir = await newCacheDir();
		await mkdir(join(cacheDir, OVERRIDES_FILE_NAME));
		const warn = vi.fn();
		const [row] = await price([usageRow({ tokens: { input: M } })], {
			cacheDir,
			fetch: fakeFetch(LITELLM_FIXTURE),
			warn,
		});
		expect(row?.notionalCost).toBeCloseTo(3, 9);
		expect(warn).toHaveBeenCalledTimes(1);
		expect(warn.mock.calls[0]?.[0]).toContain(OVERRIDES_FILE_NAME);
	});

	it("no file at all is the normal case: no warning, nothing marked", async () => {
		const { priced, warn } = await priceWithOverrides(
			[usageRow({ tokens: { input: M } })],
			undefined,
		);
		expect(priced[0]?.notionalCost).toBeCloseTo(3, 9);
		expect(priced[0]).not.toHaveProperty("overridden");
		expect(warn).not.toHaveBeenCalled();
	});

	it("a warn that throws does not stop pricing", async () => {
		const cacheDir = await newCacheDir();
		await writeOverrides(cacheDir, "{ not json");
		const [row] = await price([usageRow({ tokens: { input: M } })], {
			cacheDir,
			fetch: fakeFetch(LITELLM_FIXTURE),
			warn: () => {
				throw new Error("closed pipe");
			},
		});
		expect(row?.notionalCost).toBeCloseTo(3, 9);
	});
});

describe("parsePriceOverrides", () => {
	it("converts per-million rates to per-token rates and accepts zero", () => {
		const result = parsePriceOverrides(
			JSON.stringify({ "p/m": { input: 3, output: 0, cacheWrite: 3.75 } }),
		);
		expect(result.ok).toBe(true);
		if (!result.ok) return;
		const rates = result.overrides.get("p\u0000m");
		expect(rates?.input).toBeCloseTo(3e-6, 15);
		expect(rates?.output).toBe(0);
		expect(rates?.cacheWrite).toBeCloseTo(3.75e-6, 15);
		expect(rates).not.toHaveProperty("cacheRead");
	});

	it("an empty object is a valid file with no overrides", () => {
		const result = parsePriceOverrides("{}");
		expect(result.ok && result.overrides.size).toBe(0);
	});
});
