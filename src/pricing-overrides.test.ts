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
import { OVERRIDES_FILE_NAME } from "./pricing-overrides.js";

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

describe("price overrides: the cache-write rate and 1-hour writes", () => {
	const table = {
		"claude-sonnet-4-5": {
			...(LITELLM_FIXTURE["claude-sonnet-4-5"] as Record<string, unknown>),
			cache_creation_input_token_cost_above_1hr: 6e-6,
		},
	};
	const run = async (overrides: unknown) => {
		const cacheDir = await newCacheDir();
		await writeOverrides(cacheDir, overrides);
		const [row] = await price(
			[usageRow({ tokens: { cacheWrite: M, cacheWrite1h: 0.6 * M } })],
			{ cacheDir, fetch: fakeFetch(table), warn: vi.fn() },
		);
		return row;
	};

	it("applies an override's cacheWrite to both kinds of write, not just the 5-minute ones", async () => {
		const row = await run({ [SONNET_KEY]: { cacheWrite: 0.5 } });
		expect(row?.notionalCost).toBeCloseTo(0.5, 9);
		expect(row?.rateCard.rates?.cacheWrite).toBe(0.5);
		expect(row?.rateCard.rates).not.toHaveProperty("cacheWrite1h");
	});

	it("keeps the table's 1-hour rate when the override gives other rates only", async () => {
		const row = await run({ [SONNET_KEY]: { input: 1 } });
		expect(row?.notionalCost).toBeCloseTo(5.1, 9);
		expect(row?.rateCard.rates?.cacheWrite1h).toBe(6);
	});
});

describe("price overrides: long-context tiers", () => {
	const table = {
		"claude-sonnet-4-5": {
			...(LITELLM_FIXTURE["claude-sonnet-4-5"] as Record<string, unknown>),
			input_cost_per_token_above_200k_tokens: 6e-6,
			output_cost_per_token_above_200k_tokens: 22.5e-6,
			cache_read_input_token_cost_above_200k_tokens: 6e-7,
		},
	};
	const run = async (overrides: unknown) => {
		const cacheDir = await newCacheDir();
		await writeOverrides(cacheDir, overrides);
		const [row] = await price(
			[usageRow({ tokens: { input: 300_000, output: M, cacheRead: M } })],
			{ cacheDir, fetch: fakeFetch(table), warn: vi.fn() },
		);
		return row;
	};

	it("applies the rates an override gives at every size, in place of the table's tier for them, and keeps the table's tier for the rates it leaves out", async () => {
		const row = await run({ [SONNET_KEY]: { input: 1, cacheRead: 0.1 } });
		// input 1 and cache read 0.1 at 300,000+ input side; output stays the tier's 22.5
		expect(row?.notionalCost).toBeCloseTo(0.3 + 22.5 + 0.1, 9);
		expect(row?.rateCard).toMatchObject({
			rates: {
				input: 1,
				cacheRead: 0.1,
				tiers: [{ threshold: 200_000, input: 1, output: 22.5, cacheRead: 0.1 }],
			},
			tableKey: "claude-sonnet-4-5",
		});
	});

	it("drops the table's tier 1-hour cache-write rate when the override gives a cacheWrite", async () => {
		const withTier1h = {
			"claude-sonnet-4-5": {
				...(table["claude-sonnet-4-5"] as Record<string, unknown>),
				cache_creation_input_token_cost_above_1hr_above_200k_tokens: 12e-6,
			},
		};
		const cacheDir = await newCacheDir();
		await writeOverrides(cacheDir, { [SONNET_KEY]: { cacheWrite: 0.5 } });
		const [row] = await price(
			[usageRow({ tokens: { cacheWrite: 300_000, cacheWrite1h: 100_000 } })],
			{ cacheDir, fetch: fakeFetch(withTier1h), warn: vi.fn() },
		);
		// All 300,000 writes at the override's 0.5 per million, not 100,000 of them at 12.
		expect(row?.notionalCost).toBeCloseTo(0.15, 9);
		for (const tier of row?.rateCard.rates?.tiers ?? []) {
			expect(tier).not.toHaveProperty("cacheWrite1h");
		}
	});

	it("names the table key when only a tier, and no base rate, is still the table's", async () => {
		const tierOnly = {
			"claude-sonnet-4-5": {
				litellm_provider: "anthropic",
				mode: "chat",
				input_cost_per_token: 3e-6,
				output_cost_per_token: 15e-6,
				cache_read_input_token_cost_above_200k_tokens: 6e-7,
			},
		};
		const cacheDir = await newCacheDir();
		await writeOverrides(cacheDir, { [SONNET_KEY]: { input: 1, output: 2 } });
		const [row] = await price([usageRow({ tokens: { input: 1 } })], {
			cacheDir,
			fetch: fakeFetch(tierOnly),
			warn: vi.fn(),
		});
		expect(row?.rateCard.tableKey).toBe("claude-sonnet-4-5");
	});

	it("leaves no tier, and no table key, when the override gives every rate the tier had", async () => {
		const row = await run({
			[SONNET_KEY]: { input: 1, output: 2, cacheRead: 0.1, cacheWrite: 0.5 },
		});
		expect(row?.notionalCost).toBeCloseTo(0.3 + 2 + 0.1, 9);
		expect(row?.rateCard.rates).not.toHaveProperty("tiers");
		expect(row?.rateCard.tableKey).toBeNull();
		expect(row?.longContextThreshold).toBeUndefined();
	});

	it("gives a model the table lacks no tier, so its rates apply at every size", async () => {
		const cacheDir = await newCacheDir();
		await writeOverrides(cacheDir, {
			"anthropic/no-such-model": { input: 1, output: 2 },
		});
		const [own] = await price(
			[usageRow({ model: "no-such-model", tokens: { input: 300_000 } })],
			{ cacheDir, fetch: failingFetch(), warn: vi.fn() },
		);
		expect(own?.notionalCost).toBeCloseTo(0.3, 9);
		expect(own?.rateCard.rates).not.toHaveProperty("tiers");
	});
});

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

	it("cannot price a model the table lacks from an output-only override either", async () => {
		const { priced } = await priceWithOverrides(
			[
				usageRow({
					provider: "example-gateway",
					model: "example-model",
					tokens: { output: M, cacheRead: M },
				}),
			],
			{ "example-gateway/example-model": { output: 4, cacheRead: 0.1 } },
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

describe("price overrides: rate bounds", () => {
	it("accepts a rate of exactly 1000000 USD per million tokens, the inclusive ceiling", async () => {
		const { priced, warn } = await priceWithOverrides(
			[usageRow({ tokens: { input: M, output: M } })],
			{ [SONNET_KEY]: { input: 1_000_000, output: 1 } },
		);
		expect(warn).not.toHaveBeenCalled();
		expect(priced[0]?.overridden).toBe(true);
		expect(priced[0]?.notionalCost).toBeCloseTo(1_000_001, 6);
	});

	it("accepts a rate of zero: a free model costs nothing and is still priced", async () => {
		const { priced, warn } = await priceWithOverrides(
			[
				usageRow({
					provider: "example-gateway",
					model: "example-model",
					tokens: { input: M, output: M },
				}),
			],
			{ "example-gateway/example-model": { input: 0, output: 0 } },
		);
		expect(warn).not.toHaveBeenCalled();
		expect(priced[0]?.notionalCost).toBe(0);
		expect(priced[0]?.unpriced).toBe(false);
		expect(priced[0]?.overridden).toBe(true);
	});
});

describe("price overrides: a bad file is reported and ignored", () => {
	// Each case: the offending key, field or reason the warning must name (beside the file name).
	const BAD: [string, unknown, string[]][] = [
		["is not JSON", "{ not json", ["not valid JSON"]],
		["is empty", "", ["not valid JSON"]],
		["is a JSON array", [], ["JSON object"]],
		["is JSON null", "null", ["JSON object"]],
		[
			"has an entry that is not an object",
			{ [SONNET_KEY]: 3 },
			[JSON.stringify(SONNET_KEY), "object"],
		],
		[
			"has a key with no provider/model split",
			{ "claude-sonnet-4-5": { input: 1 } },
			[JSON.stringify("claude-sonnet-4-5"), "provider/model"],
		],
		[
			"has a key with an empty model",
			{ "anthropic/": { input: 1 } },
			[JSON.stringify("anthropic/"), "provider/model"],
		],
		[
			"has a key with an empty provider",
			{ "/claude-sonnet-4-5": { input: 1 } },
			[JSON.stringify("/claude-sonnet-4-5"), "provider/model"],
		],
		[
			"has an entry with no rates",
			{ [SONNET_KEY]: {} },
			[JSON.stringify(SONNET_KEY), "no rate"],
		],
		[
			"has an unknown field (a misspelled rate)",
			{ [SONNET_KEY]: { input: 1, cache_read: 1 } },
			[JSON.stringify(SONNET_KEY), JSON.stringify("cache_read")],
		],
		[
			"has a rate that is not a number",
			{ [SONNET_KEY]: { input: "1" } },
			[`${JSON.stringify(SONNET_KEY)}.input`],
		],
		[
			"has a negative rate",
			{ [SONNET_KEY]: { input: -1 } },
			[`${JSON.stringify(SONNET_KEY)}.input`],
		],
		[
			"has a rate above a million dollars per million tokens",
			{ [SONNET_KEY]: { input: 1_000_001 } },
			[`${JSON.stringify(SONNET_KEY)}.input`],
		],
	];

	it.each(BAD)(
		"a file that %s: one stderr line, whole file ignored",
		async (_name, body, needles) => {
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
			expect(message).toContain(OVERRIDES_FILE_NAME);
			for (const needle of needles) expect(message).toContain(needle);
		},
	);

	// The key carries an escaped newline: every reason shape must quote it, not splice it in raw.
	const NL_KEY = "anthropic/claude\nsonnet";
	it.each([
		["a non-object entry", { [NL_KEY]: 3 }],
		["an unknown field", { [NL_KEY]: { input: 1, bogus: 1 } }],
		["a rate out of bounds", { [NL_KEY]: { input: -1 } }],
		["an entry that sets no rate", { [NL_KEY]: {} }],
		["a key with no provider/model split", { "claude\nsonnet": { input: 1 } }],
	])(
		"keeps a key with control characters on one line in the warning for %s",
		async (_name, body) => {
			const { warn } = await priceWithOverrides(
				[usageRow({ tokens: { input: M } })],
				body,
			);
			expect(warn).toHaveBeenCalledTimes(1);
			const message = warn.mock.calls[0]?.[0] as string;
			expect(message).not.toMatch(/[\r\n]/);
			expect(message).toContain("\\n");
		},
	);

	it("an unknown field with a newline in its name is quoted too", async () => {
		const { warn } = await priceWithOverrides(
			[usageRow({ tokens: { input: M } })],
			{ [SONNET_KEY]: { "in\nput": 1 } },
		);
		const message = warn.mock.calls[0]?.[0] as string;
		expect(message).not.toMatch(/[\r\n]/);
		expect(message).toContain(JSON.stringify("in\nput"));
	});

	it("reads a file that starts with a UTF-8 byte order mark (Windows PowerShell writes one)", async () => {
		const { priced, warn } = await priceWithOverrides(
			[usageRow({ tokens: { input: M } })],
			`\uFEFF${JSON.stringify({ [SONNET_KEY]: { input: 1 } })}`,
		);
		expect(warn).not.toHaveBeenCalled();
		expect(priced[0]?.notionalCost).toBeCloseTo(1, 9);
		expect(priced[0]?.overridden).toBe(true);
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

	it("an empty object is a valid file: no warning, nothing marked", async () => {
		const { priced, warn } = await priceWithOverrides(
			[usageRow({ tokens: { input: M } })],
			"{}",
		);
		expect(priced[0]?.notionalCost).toBeCloseTo(3, 9);
		expect(priced[0]).not.toHaveProperty("overridden");
		expect(warn).not.toHaveBeenCalled();
	});
});

describe("price overrides: where the file is looked for", () => {
	// Production (cli.ts) passes no `cacheDir`: the file is found beside the cached table, at
	// $XDG_CACHE_HOME/my-usage or ~/.cache/my-usage.
	async function priceFrom(
		cacheFolder: string,
		options: { env: Record<string, string>; homeDir: string },
	) {
		await mkdir(cacheFolder, { recursive: true });
		await writeOverrides(cacheFolder, { [SONNET_KEY]: { input: 1 } });
		const warn = vi.fn();
		const [row] = await price([usageRow({ tokens: { input: M } })], {
			...options,
			fetch: fakeFetch(LITELLM_FIXTURE),
			warn,
		});
		expect(warn).not.toHaveBeenCalled();
		return row;
	}

	it("finds the file in $XDG_CACHE_HOME/my-usage when that is set", async () => {
		const root = await newCacheDir();
		const row = await priceFrom(join(root, "xdg", "my-usage"), {
			env: { XDG_CACHE_HOME: join(root, "xdg") },
			homeDir: join(root, "home"),
		});
		expect(row?.notionalCost).toBeCloseTo(1, 9);
		expect(row?.overridden).toBe(true);
	});

	it("finds the file in ~/.cache/my-usage when XDG_CACHE_HOME is unset", async () => {
		const root = await newCacheDir();
		const home = join(root, "home");
		const row = await priceFrom(join(home, ".cache", "my-usage"), {
			env: {},
			homeDir: home,
		});
		expect(row?.notionalCost).toBeCloseTo(1, 9);
		expect(row?.overridden).toBe(true);
	});
});

describe("price overrides: the rate card a row carries (myusage-gow.51)", () => {
	const cardOf = async (row: ReturnType<typeof usageRow>, overrides: unknown) =>
		(await priceWithOverrides([row], overrides)).priced[0]?.rateCard;

	it("an override that gives every rate shows those rates, marked, and names no table key when none of the table's rates remain", async () => {
		const card = await cardOf(usageRow(), {
			[SONNET_KEY]: { input: 1, output: 2, cacheRead: 0.1, cacheWrite: 0.5 },
		});
		expect(card).toEqual({
			provider: "anthropic",
			model: "claude-sonnet-4-5",
			rates: {
				input: 1,
				output: 2,
				cacheRead: 0.1,
				cacheWrite: 0.5,
				reasoning: null,
			},
			tableKey: null,
			listPrice: false,
			overridden: true,
		});
	});

	it("names the table key when the only rate still coming from the table is its 1-hour cache-write rate", async () => {
		const cacheDir = await newCacheDir();
		await writeOverrides(cacheDir, {
			[SONNET_KEY]: { input: 1, output: 2, cacheRead: 0.1 },
		});
		const [row] = await price([usageRow()], {
			cacheDir,
			fetch: fakeFetch({
				"claude-sonnet-4-5": {
					litellm_provider: "anthropic",
					input_cost_per_token: 3e-6,
					output_cost_per_token: 1.5e-5,
					cache_creation_input_token_cost_above_1hr: 6e-6,
				},
			}),
			warn: vi.fn(),
		});
		expect(row?.rateCard).toMatchObject({
			rates: { cacheWrite: null, cacheWrite1h: 6 },
			tableKey: "claude-sonnet-4-5",
			overridden: true,
		});
	});

	it("an override that gives one rate shows it over the table entry's, and names the key the rest came from", async () => {
		const card = await cardOf(usageRow(), { [SONNET_KEY]: { output: 20 } });
		expect(card).toMatchObject({
			rates: {
				input: 3,
				output: 20,
				cacheRead: 0.3,
				cacheWrite: 3.75,
				reasoning: null,
			},
			tableKey: "claude-sonnet-4-5",
			overridden: true,
			listPrice: false,
		});
	});

	it("names the key even when every settable rate is overridden, if the table's reasoning rate is still the one in effect", async () => {
		const card = await cardOf(
			usageRow({ provider: "google", model: "gemini-robotics-er-2-preview" }),
			{
				"google/gemini-robotics-er-2-preview": {
					input: 2,
					output: 6,
					cacheRead: 0.2,
					cacheWrite: 2.5,
				},
			},
		);
		expect(card?.rates).toEqual({
			input: 2,
			output: 6,
			cacheRead: 0.2,
			cacheWrite: 2.5,
			reasoning: 10,
		});
		expect(card?.tableKey).toBe("gemini/gemini-robotics-er-2-preview");
	});

	it("an override with no table entry shows its own rates, a rate it leaves out as none, and no table key", async () => {
		const card = await cardOf(
			usageRow({ provider: "example-gateway", model: "example-model" }),
			{ "example-gateway/example-model": { input: 1, output: 4 } },
		);
		expect(card).toEqual({
			provider: "example-gateway",
			model: "example-model",
			rates: {
				input: 1,
				output: 4,
				cacheRead: null,
				cacheWrite: null,
				reasoning: null,
			},
			tableKey: null,
			listPrice: false,
			overridden: true,
		});
	});

	it("an override over a list-price fallback is the person's own figure: no longer the list price, and the key it still takes rates from is named", async () => {
		const card = await cardOf(
			usageRow({ provider: "github-copilot", model: "claude-opus-5" }),
			{ "github-copilot/claude-opus-5": { output: 30 } },
		);
		expect(card).toMatchObject({
			rates: { input: 5, output: 30 },
			tableKey: "claude-opus-5",
			listPrice: false,
			overridden: true,
		});
	});

	it("an override that cannot price the row (no input or output from either side) leaves the model with no rate set, unmarked", async () => {
		const card = await cardOf(
			usageRow({ provider: "example-gateway", model: "example-model" }),
			{ "example-gateway/example-model": { cacheRead: 0.1 } },
		);
		expect(card).toMatchObject({
			rates: null,
			tableKey: null,
			overridden: false,
		});
	});

	it("keeps the table's card for a model the file does not name", async () => {
		const card = await cardOf(usageRow(), {
			"anthropic/claude-opus-5": { input: 1 },
		});
		expect(card).toMatchObject({
			rates: { input: 3, output: 15 },
			tableKey: "claude-sonnet-4-5",
			overridden: false,
		});
	});
});
