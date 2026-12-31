import { writeFile } from "node:fs/promises";
import { join } from "node:path";
import { describe, expect, it, vi } from "vitest";
import {
	failingFetch,
	fakeFetch,
	forbiddenFetch,
	LITELLM_FIXTURE,
	usageRow,
	useTempCacheDirs,
} from "./pricing.fixtures.js";
import { createPricer, price } from "./pricing.js";
import type { NormalizedUsageRow } from "./sources/types.js";

const newCacheDir = useTempCacheDirs();

/** Prices rows against a table served by a fake fetch into a fresh cache dir. */
async function priceWith(
	rows: ReturnType<typeof usageRow>[],
	table: Record<string, Record<string, unknown>> = LITELLM_FIXTURE,
) {
	return price(rows, {
		cacheDir: await newCacheDir(),
		fetch: fakeFetch(table),
		warn: () => {},
	});
}

const M = 1_000_000;

/** A claude-sonnet-4-5 entry with the 5-minute cache-write rate and, when given, the 1-hour one. */
function sonnet(oneHour?: number): Record<string, Record<string, unknown>> {
	return {
		"claude-sonnet-4-5": {
			litellm_provider: "anthropic",
			mode: "chat",
			input_cost_per_token: 0.000003,
			output_cost_per_token: 0.000015,
			cache_read_input_token_cost: 3e-7,
			cache_creation_input_token_cost: 3.75e-6,
			...(oneHour === undefined
				? {}
				: { cache_creation_input_token_cost_above_1hr: oneHour }),
		},
	};
}

describe("price: 1-hour cache writes", () => {
	const writes = (cacheWrite1h?: number) =>
		usageRow({ tokens: { cacheWrite: 1 * M, cacheWrite1h } });

	it("prices 1,000,000 cache-write tokens of which 600,000 are 1-hour at 5.10 USD (not 3.75, not 6.00)", async () => {
		const [row] = await priceWith([writes(0.6 * M)], sonnet(6e-6));
		// 400,000 x 3.75e-6 + 600,000 x 6e-6
		expect(row?.unpriced).toBe(false);
		expect(row?.notionalCost).toBeCloseTo(5.1, 9);
	});

	it("prices every cache-write token at the cache-write rate when the entry has no 1-hour rate", async () => {
		const [row] = await priceWith([writes(0.6 * M)], sonnet());
		expect(row?.notionalCost).toBeCloseTo(3.75, 9);
	});

	it("prices a row with no 1-hour count at the cache-write rate, even on an entry with a 1-hour rate", async () => {
		const [row] = await priceWith([writes()], sonnet(6e-6));
		expect(row?.notionalCost).toBeCloseTo(3.75, 9);
	});

	it("prices a row whose writes are all 1-hour at the 1-hour rate", async () => {
		const [row] = await priceWith([writes(1 * M)], sonnet(6e-6));
		expect(row?.notionalCost).toBeCloseTo(6, 9);
	});

	it("does not bill 1-hour tokens beyond the cache-write total", async () => {
		const [row] = await priceWith([writes(5 * M)], sonnet(6e-6));
		expect(row?.notionalCost).toBeCloseTo(6, 9);
	});

	it("leaves a response unpriced when it wrote 5-minute tokens and the entry has only a 1-hour rate", async () => {
		const table = sonnet(6e-6);
		const entry = table["claude-sonnet-4-5"] as Record<string, unknown>;
		delete entry.cache_creation_input_token_cost;
		const [mixed, allOneHour] = await priceWith(
			[writes(0.6 * M), writes(1 * M)],
			table,
		);
		expect(mixed?.unpriced).toBe(true);
		expect(allOneHour?.unpriced).toBe(false);
		expect(allOneHour?.notionalCost).toBeCloseTo(6, 9);
	});

	it("puts the 1-hour rate on the rate card in USD per million tokens, and leaves the key off an entry without one", async () => {
		const [with1h] = await priceWith([writes()], sonnet(6e-6));
		const [without] = await priceWith([writes()], sonnet());
		expect(with1h?.rateCard.rates?.cacheWrite).toBe(3.75);
		expect(with1h?.rateCard.rates?.cacheWrite1h).toBe(6);
		expect(without?.rateCard.rates).not.toHaveProperty("cacheWrite1h");
	});
});

/** An entry with 200k and 512k tiers: rates in USD per token, each tier one step dearer. */
function tiered(
	tiers: Record<string, unknown> = {},
): Record<string, Record<string, unknown>> {
	return {
		"claude-sonnet-4-5": {
			litellm_provider: "anthropic",
			mode: "chat",
			input_cost_per_token: 3e-6,
			output_cost_per_token: 15e-6,
			cache_read_input_token_cost: 3e-7,
			cache_creation_input_token_cost: 3.75e-6,
			input_cost_per_token_above_200k_tokens: 6e-6,
			output_cost_per_token_above_200k_tokens: 22.5e-6,
			cache_read_input_token_cost_above_200k_tokens: 6e-7,
			...tiers,
		},
	};
}

describe("price: long-context tiers", () => {
	const row = (tokens: Partial<NormalizedUsageRow["tokens"]>) =>
		usageRow({ tokens });

	it("prices an input side of exactly 200,000 tokens at the base rates and 200,001 at the tier's", async () => {
		const [at, over] = await priceWith(
			[
				row({ input: 200_000, output: 1_000 }),
				row({ input: 200_001, output: 1_000 }),
			],
			tiered(),
		);
		expect(at?.notionalCost).toBeCloseTo(200_000 * 3e-6 + 1_000 * 15e-6, 9);
		expect(at?.longContextThreshold).toBeUndefined();
		expect(over?.notionalCost).toBeCloseTo(200_001 * 6e-6 + 1_000 * 22.5e-6, 9);
		expect(over?.longContextThreshold).toBe(200_000);
	});

	it("counts input, cache read and cache write toward the threshold: 10,000 input and 250,000 cache read cost 0.2325 USD with 1,000 output, not 0.12", async () => {
		const [long] = await priceWith(
			[row({ input: 10_000, cacheRead: 250_000, output: 1_000 })],
			tiered(),
		);
		expect(long?.notionalCost).toBeCloseTo(0.06 + 0.15 + 0.0225, 9);
		const [writes] = await priceWith(
			[row({ cacheWrite: 200_001 })],
			tiered({ cache_creation_input_token_cost_above_200k_tokens: 7.5e-6 }),
		);
		expect(writes?.notionalCost).toBeCloseTo(200_001 * 7.5e-6, 9);
	});

	it("counts a non-finite or negative bucket as zero toward the threshold", async () => {
		const [infinite, negative] = await priceWith(
			[
				row({
					input: 150_000,
					cacheRead: Number.POSITIVE_INFINITY,
					output: 1_000,
				}),
				row({ input: 250_000, cacheWrite: -100_000 }),
			],
			tiered(),
		);
		// The infinite cache read counts as zero: 150,000 is not above 200,000, so base rates.
		expect(infinite?.notionalCost).toBeCloseTo(0.45 + 0.015, 9);
		expect(infinite?.longContextThreshold).toBeUndefined();
		// The negative cache write counts as zero: 250,000 is above 200,000, so the tier's.
		expect(negative?.notionalCost).toBeCloseTo(1.5, 9);
		expect(negative?.longContextThreshold).toBe(200_000);
	});

	it("does not count output toward the threshold: 150,000 input and 100,000 output cost 1.95 USD", async () => {
		const [short] = await priceWith(
			[row({ input: 150_000, output: 100_000 })],
			tiered(),
		);
		expect(short?.notionalCost).toBeCloseTo(0.45 + 1.5, 9);
		expect(short?.longContextThreshold).toBeUndefined();
	});

	it("falls back to the base rate for a bucket the tier lacks", async () => {
		const [cached] = await priceWith(
			[row({ input: 1_000, cacheWrite: 300_000 })],
			tiered(),
		);
		// The tier gives no cache-write rate: 3.75e-6 stays.
		expect(cached?.notionalCost).toBeCloseTo(
			1_000 * 6e-6 + 300_000 * 3.75e-6,
			9,
		);
	});

	it("applies the largest tier a response exceeds when an entry has two", async () => {
		const table = tiered({
			input_cost_per_token_above_512k_tokens: 12e-6,
		});
		const [mid, big] = await priceWith(
			[row({ input: 300_000 }), row({ input: 600_000 })],
			table,
		);
		expect(mid?.notionalCost).toBeCloseTo(300_000 * 6e-6, 9);
		expect(big?.notionalCost).toBeCloseTo(600_000 * 12e-6, 9);
		expect(big?.longContextThreshold).toBe(512_000);
	});

	it("prices the 1-hour cache writes at the tier's 1-hour rate, and at the base 1-hour rate when the tier has none", async () => {
		const table = tiered({
			cache_creation_input_token_cost_above_1hr: 6e-6,
			cache_creation_input_token_cost_above_200k_tokens: 7.5e-6,
			cache_creation_input_token_cost_above_1hr_above_200k_tokens: 12e-6,
		});
		const writes = { cacheWrite: 300_000, cacheWrite1h: 100_000 };
		const [tierRate] = await priceWith([row(writes)], table);
		// 200,000 x 7.5e-6 + 100,000 x 12e-6
		expect(tierRate?.notionalCost).toBeCloseTo(1.5 + 1.2, 9);
		delete (table["claude-sonnet-4-5"] as Record<string, unknown>)
			.cache_creation_input_token_cost_above_1hr_above_200k_tokens;
		const [baseRate] = await priceWith([row(writes)], table);
		// 200,000 x 7.5e-6 + 100,000 x 6e-6
		expect(baseRate?.notionalCost).toBeCloseTo(1.5 + 0.6, 9);
	});

	it("bills reasoning tokens at the base reasoning rate when the entry has one, and at the tier's output rate otherwise", async () => {
		const tokens = { input: 250_000, reasoning: 1_000 };
		const [own] = await priceWith(
			[row(tokens)],
			tiered({ output_cost_per_reasoning_token: 2e-5 }),
		);
		expect(own?.notionalCost).toBeCloseTo(250_000 * 6e-6 + 1_000 * 2e-5, 9);
		const [asOutput] = await priceWith([row(tokens)], tiered());
		expect(asOutput?.notionalCost).toBeCloseTo(
			250_000 * 6e-6 + 1_000 * 22.5e-6,
			9,
		);
	});

	it("leaves a long response unpriced when the base entry has no rate for a bucket it uses", async () => {
		const table = tiered();
		delete (table["claude-sonnet-4-5"] as Record<string, unknown>)
			.cache_creation_input_token_cost;
		const [unpriced] = await priceWith([row({ cacheWrite: 300_000 })], table);
		expect(unpriced?.unpriced).toBe(true);
		expect(unpriced?.longContextThreshold).toBeUndefined();
	});

	it("prices an entry with no tier keys as before, whatever the size", async () => {
		const [huge] = await priceWith(
			[row({ input: 5_000_000 })],
			LITELLM_FIXTURE,
		);
		expect(huge?.notionalCost).toBeCloseTo(15, 9);
		expect(huge?.longContextThreshold).toBeUndefined();
		expect(huge?.rateCard.rates).not.toHaveProperty("tiers");
	});

	it("puts each tier on the rate card in USD per million tokens, with the base rate where the tier has none", async () => {
		const [priced] = await priceWith([row({ input: 1 })], tiered());
		expect(priced?.rateCard.rates?.tiers).toEqual([
			{
				threshold: 200_000,
				input: 6,
				output: 22.5,
				cacheRead: 0.6,
				cacheWrite: 3.75,
				reasoning: null,
			},
		]);
		expect(priced?.rateCard.rates?.input).toBe(3);
	});
});

describe("price: cost model", () => {
	it("returns no rows for no rows, without touching the network", async () => {
		const fetch = forbiddenFetch();
		const out = await price([], { cacheDir: await newCacheDir(), fetch });
		expect(out).toEqual([]);
		expect(fetch).not.toHaveBeenCalled();
	});

	it("prices every bucket at its own published rate", async () => {
		const [row] = await priceWith([
			usageRow({
				provider: "anthropic",
				model: "claude-sonnet-4-5",
				tokens: {
					input: 1 * M,
					output: 0.1 * M,
					cacheRead: 2 * M,
					cacheWrite: 0.5 * M,
				},
			}),
		]);
		// input 1M x 3e-6 + output 100k x 1.5e-5 + cache-read 2M x 3e-7 + cache-write 500k x 3.75e-6
		expect(row?.unpriced).toBe(false);
		expect(row?.notionalCost).toBeCloseTo(3 + 1.5 + 0.6 + 1.875, 9);
	});

	it("puts the rates a row was priced at beside its cost, on the same row", async () => {
		const [row] = await priceWith([
			usageRow({
				provider: "anthropic",
				model: "claude-sonnet-4-5",
				tokens: { input: 1 * M, output: 0.1 * M },
			}),
		]);
		expect(row?.rateCard.rates).toMatchObject({ input: 3, output: 15 });
		expect(row?.notionalCost).toBeCloseTo(4.5, 9);
	});

	it("keeps the source row's fields and order", async () => {
		const a = usageRow({ messageId: "a", tokens: { input: 10 } });
		const b = usageRow({ messageId: "b", model: "no-such-model" });
		const out = await priceWith([a, b]);
		expect(out.map((r) => r.messageId)).toEqual(["a", "b"]);
		expect(out[0]).toMatchObject({ ...a, unpriced: false });
		expect(out[1]).toMatchObject({ ...b, unpriced: true });
	});

	it("bills reasoning at the dedicated reasoning rate when the table has one", async () => {
		const [row] = await priceWith([
			usageRow({
				provider: "google",
				model: "gemini-robotics-er-2-preview",
				// opencode stores output WITHOUT reasoning, so these buckets are disjoint.
				tokens: { input: 1000, output: 2000, reasoning: 500 },
			}),
		]);
		// 1000 x 1e-6 + 2000 x 5e-6 + 500 x 1e-5
		expect(row?.notionalCost).toBeCloseTo(0.016, 12);
	});

	it("bills reasoning at the output rate when the table has no reasoning rate, never twice", async () => {
		const [row] = await priceWith([
			usageRow({
				provider: "anthropic",
				model: "claude-sonnet-4-5",
				tokens: { output: 1000, reasoning: 500 },
			}),
		]);
		// (1000 + 500) x 1.5e-5, each token counted once
		expect(row?.notionalCost).toBeCloseTo(0.0225, 12);
	});

	it("treats input as already excluding cached tokens (no double charge)", async () => {
		const [row] = await priceWith([
			usageRow({
				provider: "openai",
				model: "gpt-5",
				tokens: { input: 1000, cacheRead: 9000 },
			}),
		]);
		// 1000 x 1.25e-6 + 9000 x 1.25e-7, not 10000 x 1.25e-6
		expect(row?.notionalCost).toBeCloseTo(0.00125 + 0.001125, 12);
	});

	it("never yields NaN or negative cost from bad token counts", async () => {
		const [row] = await priceWith([
			usageRow({
				provider: "anthropic",
				model: "claude-sonnet-4-5",
				tokens: {
					input: Number.NaN,
					output: 1 * M,
					reasoning: -50,
					cacheRead: Number.POSITIVE_INFINITY,
					cacheWrite: -1,
				},
			}),
		]);
		expect(row?.unpriced).toBe(false);
		expect(row?.notionalCost).toBeCloseTo(15, 9);
	});

	it("leaves the row unpriced instead of an absurd notional cost when the table entry has an absurd rate (bead example: 1e300)", async () => {
		const corrupted = {
			...LITELLM_FIXTURE,
			"claude-sonnet-4-5": {
				...LITELLM_FIXTURE["claude-sonnet-4-5"],
				input_cost_per_token: 1e300,
			},
		};
		const [row] = await priceWith(
			[
				usageRow({
					provider: "anthropic",
					model: "claude-sonnet-4-5",
					tokens: { input: M },
				}),
			],
			corrupted,
		);
		expect(row).toMatchObject({ notionalCost: 0, unpriced: true });
	});
});

describe("price: reasoningUnreported", () => {
	// A source with no reasoning split flags its rows; pricing must carry the flag through every
	// path it can take, since the Efficiency section reads it off the priced rows.
	it.each([
		["priced", { provider: "anthropic", model: "claude-sonnet-4-5" }],
		["unpriced", { provider: "anthropic", model: "no-such-model" }],
		[
			"first-party fallback",
			{ provider: "github-copilot", model: "claude-opus-5" },
		],
	])(
		"keeps the flag on a %s row, and leaves it absent when the source set none",
		async (_path, who) => {
			const flagged = usageRow({
				...who,
				source: "claude",
				messageId: "flagged",
				tokens: { input: 10 },
			});
			flagged.reasoningUnreported = true;
			const plain = usageRow({
				...who,
				messageId: "plain",
				tokens: { input: 10 },
			});
			const [out, outPlain] = await priceWith([flagged, plain]);
			expect(out?.reasoningUnreported).toBe(true);
			expect(outPlain?.reasoningUnreported).toBeUndefined();
		},
	);
});

describe("price: warn never throws", () => {
	it("resolves normally even when the injected warn function throws", async () => {
		// A fetch failure with no cache is the path that reports through warn.
		const throwingWarn = () => {
			throw new Error("warn blew up");
		};

		const out = await price([usageRow({ tokens: { input: 5 } })], {
			cacheDir: await newCacheDir(),
			fetch: failingFetch(),
			warn: throwingWarn,
		});

		expect(out).toMatchObject([{ notionalCost: 0, unpriced: true }]);
	});

	it("resolves normally even when the default warn's write to stderr fails (as a closed pipe does with EPIPE)", async () => {
		const epipe = Object.assign(new Error("write EPIPE"), { code: "EPIPE" });
		const writeSpy = vi
			.spyOn(process.stderr, "write")
			.mockImplementation(() => {
				throw epipe;
			});
		try {
			const out = await price([usageRow({ tokens: { input: 5 } })], {
				cacheDir: await newCacheDir(),
				fetch: failingFetch(),
				// No warn injected: exercises the default warn, which writes to process.stderr.
			});

			expect(out).toMatchObject([{ notionalCost: 0, unpriced: true }]);
		} finally {
			writeSpy.mockRestore();
		}
	});

	it("resolves normally even when the injected warn throws from price()'s own backstop (loadPriceTable rejects outright, not just reports a failure)", async () => {
		// A cacheDir getter that throws blows up loadPriceTable before it enters its own
		// try/catch, so the rejection reaches price()'s own catch block, which is the only
		// thing standing between a throwing warn and a rejected price() call.
		const options = {
			get cacheDir(): string {
				throw new Error("boom");
			},
			fetch: forbiddenFetch(),
			warn: () => {
				throw new Error("warn blew up");
			},
		};

		const out = await price([usageRow({ tokens: { input: 5 } })], options);

		expect(out).toMatchObject([{ notionalCost: 0, unpriced: true }]);
	});

	it("keeps a usable cached price table when the refresh-failed warning throws (a throwing warn must not discard a good cache)", async () => {
		const cacheDir = await newCacheDir();
		// Seed a real, usable cache with one successful price() call.
		await price([usageRow({ tokens: { input: M } })], {
			cacheDir,
			fetch: fakeFetch(LITELLM_FIXTURE),
			warn: () => {},
		});

		const throwingWarn = () => {
			throw new Error("warn blew up");
		};

		const [row] = await price([usageRow({ tokens: { input: M } })], {
			cacheDir,
			fetch: failingFetch(),
			refresh: true,
			warn: throwingWarn,
		});

		// The cache is still usable: a throwing warn on the refresh-failed path must not
		// discard it and must not turn a priced row into an unpriced one.
		expect(row).toMatchObject({ notionalCost: 3, unpriced: false });
	});
});

describe("price: unknown models", () => {
	it("still counts tokens, costs 0 and flags the row", async () => {
		const tokens = {
			input: 5,
			output: 6,
			reasoning: 7,
			cacheRead: 8,
			cacheWrite: 9,
		};
		const [row] = await priceWith([
			usageRow({ provider: "anthropic", model: "claude-not-a-model", tokens }),
		]);
		expect(row).toMatchObject({ notionalCost: 0, unpriced: true, tokens });
	});
});

describe("price: (provider, model) -> LiteLLM key", () => {
	// Each case uses a real (providerID, modelID) from models.dev and a real LiteLLM key.
	// Cost for 1M input tokens equals the input rate in $/M, so the rate identifies the key.
	const priced: [string, string, number][] = [
		["anthropic", "claude-sonnet-4-5", 3],
		["openai", "gpt-4o-mini", 0.15],
		// Azure has its own azure/ key with its own rate; the bare key is OpenAI's.
		["azure", "gpt-4o-mini", 0.165],
		// Bedrock regional keys are matched exactly and keep their own (premium) rate.
		["amazon-bedrock", "us.anthropic.claude-sonnet-4-5-20250929-v1:0", 3.3],
		["amazon-bedrock", "global.anthropic.claude-sonnet-4-5-20250929-v1:0", 3],
		["amazon-bedrock", "anthropic.claude-sonnet-4-5-20250929-v1:0", 3],
		["amazon-bedrock", "apac.anthropic.claude-sonnet-4-20250514-v1:0", 3],
		// Bedrock "mantle" models live under a bedrock_mantle/ key.
		["amazon-bedrock", "openai.gpt-5.5", 5.5],
		// Under both keys with identical rates: not ambiguous.
		["amazon-bedrock", "openai.gpt-oss-safeguard-20b", 0.07],
		["google-vertex-anthropic", "claude-sonnet-4-5@20250929", 3],
		["google-vertex", "claude-sonnet-4-5@20250929", 3],
		["google-vertex", "gemini-2.5-flash", 0.3],
		// Under both keys, identical effective rates (one lists a reasoning rate equal to output).
		["google-vertex", "gemini-3-flash-preview", 0.5],
		["google", "gemini-flash-latest", 0.75],
		["openrouter", "anthropic/claude-sonnet-4.5", 3],
		["xai", "grok-4", 1.25],
		["deepseek", "deepseek-chat", 0.28],
		["mistral", "mistral-large-latest", 0.5],
		["groq", "llama-3.3-70b-versatile", 0.59],
	];

	it.each(priced)(
		"%s / %s is priced at %d USD per M input tokens",
		async (provider, model, perM) => {
			const [row] = await priceWith([
				usageRow({ provider, model, tokens: { input: M } }),
			]);
			expect(row?.unpriced).toBe(false);
			expect(row?.notionalCost).toBeCloseTo(perM, 9);
			// Only fallback-priced rows carry a label.
			expect(row).not.toHaveProperty("priceLabel");
		},
	);

	const unpriced: [string, string, string][] = [
		// No prefix stripping: the bare amazon.nova-2-lite key exists, but a jp. request is not
		// guaranteed to carry the bare rate (regional keys are priced differently elsewhere).
		[
			"amazon-bedrock",
			"jp.amazon.nova-2-lite-v1:0",
			"no key; regional prefix is not stripped",
		],
		["amazon-bedrock", "us.anthropic.claude-sonnet-9-99-v1:0", "no such key"],
		// The bare key exists but belongs to Bedrock, not Anthropic.
		[
			"anthropic",
			"claude-sonnet-4-5-20250929-v1:0",
			"bare key owned by another provider",
		],
		// The bare key belongs to the Gemini API, not Vertex. gemini/gemini-flash-latest is a
		// first-party key too, but a provider that has a rule never falls back to one.
		[
			"google-vertex",
			"gemini-flash-latest",
			"bare key owned by another provider, and no fallback for a provider with a rule",
		],
		// Alias spellings are part of that fallback: they do not apply to a provider with a rule.
		["anthropic", "claude-opus-4.7", "a dotted id is not aliased here"],
		["anthropic", "", "empty model id"],
		["constructor", "__proto__", "prototype-ish ids are just unknown"],
	];

	it.each(unpriced)("%s / %s is unpriced (%s)", async (provider, model) => {
		const tokens = { input: 123, output: 45 };
		const [row] = await priceWith([usageRow({ provider, model, tokens })]);
		expect(row).toMatchObject({ notionalCost: 0, unpriced: true });
		expect(row?.tokens).toMatchObject(tokens);
		expect(row).not.toHaveProperty("priceLabel");
	});

	it("skips the table's non-model entries even when they look priceable", async () => {
		const [row] = await priceWith(
			[
				usageRow({
					provider: "anthropic",
					model: "sample_spec",
					tokens: { input: M },
				}),
			],
			{
				sample_spec: {
					litellm_provider: "anthropic",
					input_cost_per_token: 0,
					output_cost_per_token: 0,
				},
			},
		);
		expect(row).toMatchObject({ notionalCost: 0, unpriced: true });
	});

	it("leaves the row unpriced when two candidate keys disagree on price", async () => {
		// Doctored: a real entry with its rate changed so the bare and bedrock_mantle/ keys conflict.
		const conflicting = {
			...LITELLM_FIXTURE,
			"bedrock_mantle/openai.gpt-oss-safeguard-20b": {
				...LITELLM_FIXTURE["bedrock_mantle/openai.gpt-oss-safeguard-20b"],
				input_cost_per_token: 9e-8,
			},
		};
		const [row] = await priceWith(
			[
				usageRow({
					provider: "amazon-bedrock",
					model: "openai.gpt-oss-safeguard-20b",
					tokens: { input: M },
				}),
			],
			conflicting,
		);
		expect(row).toMatchObject({ notionalCost: 0, unpriced: true });
	});
});

describe("price: first-party fallback for providers without a rule", () => {
	// A row from a gateway, subscription or custom provider is priced by its bare model id
	// against first-party keys only, and says so.
	const LABEL = "notional at first-party list price";

	// Real (providerID, modelID) pairs; the rate in USD per M input tokens identifies the key.
	const priced: [string, string, number][] = [
		["github-copilot", "claude-opus-5", 5],
		// opencode Zen lists this id at 1.07 USD per M; the first-party list price is 1.25.
		["opencode", "gpt-5.1", 1.25],
		// The Gemini API's key lives under gemini/.
		["github-copilot", "gemini-3.6-flash", 0.75],
		["some-custom-provider", "grok-4", 1.25],
		["some-custom-provider", "deepseek-chat", 0.28],
		// Resellers are not first party: Azure also lists this id (azure/gpt-4o-mini at 0.165), and
		// if it counted, the two rate sets would disagree and the row would go unpriced.
		["some-custom-provider", "gpt-4o-mini", 0.15],
	];

	it.each(priced)(
		"%s / %s is priced at the first-party %d USD per M input tokens and labeled",
		async (provider, model, perM) => {
			const [row] = await priceWith([
				usageRow({ provider, model, tokens: { input: M } }),
			]);
			expect(row?.unpriced).toBe(false);
			expect(row?.notionalCost).toBeCloseTo(perM, 9);
			expect(row?.priceLabel).toBe(LABEL);
		},
	);

	// A model id the table has no first-party key for stays unpriced, exactly like a provider
	// the code has never heard of did before the fallback existed.
	const unmatched: [string, string, string][] = [
		["github-copilot", "kimi-k3", "no first-party key in the table"],
		[
			"some-custom-provider",
			"claude-sonnet-4-5-20250929-v1:0",
			"the bare key belongs to Bedrock, which is not first party",
		],
		[
			"some-custom-provider",
			"llama-3.3-70b-versatile",
			"only a host (Groq) lists it",
		],
		[
			"some-custom-provider",
			"mistral-large-latest",
			"Mistral's namespace also lists other vendors' models, so it is not consulted",
		],
		[
			"some-custom-provider",
			"anthropic/claude-sonnet-4.5",
			"only a gateway (OpenRouter) lists it",
		],
		[
			"some-custom-provider",
			"claude-sonnet-4-5@20250929",
			"only a cloud (Vertex) lists it",
		],
	];

	it.each(unmatched)("%s / %s stays unpriced (%s)", async (provider, model) => {
		const tokens = { input: 123, output: 45 };
		const [row] = await priceWith([usageRow({ provider, model, tokens })]);
		expect(row).toMatchObject({ notionalCost: 0, unpriced: true, tokens });
		expect(row).not.toHaveProperty("priceLabel");
	});

	it("leaves the row unpriced and unlabeled when a bucket with tokens has no first-party rate", async () => {
		// The id matches a first-party key, but xAI publishes no cache-write rate for it.
		const [row] = await priceWith([
			usageRow({
				provider: "some-custom-provider",
				model: "grok-4",
				tokens: { input: 1000, cacheWrite: 500 },
			}),
		]);
		expect(row).toMatchObject({ notionalCost: 0, unpriced: true });
		expect(row).not.toHaveProperty("priceLabel");
	});

	it("labels each row by its own provider when a rule provider and a ruleless one share a model id", async () => {
		const row = (provider: string) =>
			usageRow({ provider, model: "claude-opus-5", tokens: { input: M } });
		const [own, gateway, ownAgain] = await priceWith([
			row("anthropic"),
			row("github-copilot"),
			row("anthropic"),
		]);
		expect(own).not.toHaveProperty("priceLabel");
		expect(gateway?.priceLabel).toBe(LABEL);
		expect(ownAgain).not.toHaveProperty("priceLabel");
	});

	// Two first-party vendors listing the same bare id count as one answer only when every
	// rate the cost calculation uses agrees.
	// Doctored: xAI also lists `gpt-5` (the real OpenAI entry), changed one rate at a time.
	const twoVendors = (change: Record<string, unknown>) => ({
		...LITELLM_FIXTURE,
		"xai/gpt-5": {
			...LITELLM_FIXTURE["gpt-5"],
			litellm_provider: "xai",
			...change,
		},
	});
	const gpt5Row = () =>
		usageRow({
			provider: "github-copilot",
			model: "gpt-5",
			tokens: { input: M },
		});

	it("prices the row when every first-party key for the id lists the same rates", async () => {
		const [row] = await priceWith([gpt5Row()], twoVendors({}));
		expect(row?.notionalCost).toBeCloseTo(1.25, 9);
		expect(row?.priceLabel).toBe(LABEL);
	});

	it("prices the row when first-party keys list the same tier rates in a different key order", async () => {
		const table = {
			...LITELLM_FIXTURE,
			"gpt-5": {
				...LITELLM_FIXTURE["gpt-5"],
				input_cost_per_token_above_272k_tokens: 2.5e-6,
				output_cost_per_token_above_272k_tokens: 2e-5,
			},
			"xai/gpt-5": {
				...LITELLM_FIXTURE["gpt-5"],
				litellm_provider: "xai",
				output_cost_per_token_above_272k_tokens: 2e-5,
				input_cost_per_token_above_272k_tokens: 2.5e-6,
			},
		};
		const [row] = await priceWith([gpt5Row()], table);
		// One million input tokens is above 272k: the tier's 2.5e-6 applies, not the base 1.25e-6.
		expect(row?.notionalCost).toBeCloseTo(2.5, 9);
		expect(row?.priceLabel).toBe(LABEL);
	});

	it.each<[string, Record<string, unknown>]>([
		["input", { input_cost_per_token: 2e-6 }],
		// The reasoning rate is held equal to the other key's, so only output differs.
		[
			"output",
			{
				output_cost_per_token: 2e-5,
				output_cost_per_reasoning_token: 1e-5,
			},
		],
		["cache read", { cache_read_input_token_cost: 2e-7 }],
		["cache write", { cache_creation_input_token_cost: 1.5e-6 }],
		// The other key lists a 1-hour write rate and the real OpenAI entry lists none.
		["1-hour cache write", { cache_creation_input_token_cost_above_1hr: 2e-6 }],
		["long-context", { input_cost_per_token_above_200k_tokens: 2e-6 }],
		["reasoning", { output_cost_per_reasoning_token: 2e-5 }],
	])(
		"leaves the row unpriced when first-party keys differ in the %s rate",
		async (_rate, change) => {
			const [row] = await priceWith([gpt5Row()], twoVendors(change));
			expect(row).toMatchObject({ notionalCost: 0, unpriced: true });
			expect(row).not.toHaveProperty("priceLabel");
		},
	);

	// github-copilot spells Claude versions with a dot; Anthropic and LiteLLM's `anthropic` keys
	// use a dash. Each row is one MODEL_ALIASES entry: a github-copilot model id and the
	// first-party key that models.dev gives as its base_model. The table holds only the target
	// key, so a row prices only if the alias points at exactly that key. The models.dev and
	// LiteLLM evidence for each mapping is documented on the alias table in pricing-match.ts.
	//
	// One row per alias-table entry (not a couple standing in for the mechanism) is deliberate:
	// the table is evidence-backed data, acceptance criterion 4 on myusage-4xu.21 requires every
	// entry independently verified, and a silently wrong price from a retargeted or deleted
	// entry is worse than a flagged-unpriced row.
	const aliased: [string, string, number][] = [
		["claude-fable-5.1", "claude-fable-5-1", 10],
		["claude-haiku-4.5", "claude-haiku-4-5", 1],
		["claude-opus-4.5", "claude-opus-4-5", 5],
		["claude-opus-4.6", "claude-opus-4-6", 5],
		["claude-opus-4.7", "claude-opus-4-7", 5],
		["claude-opus-4.8", "claude-opus-4-8", 5],
		["claude-sonnet-4.5", "claude-sonnet-4-5", 3],
		["claude-sonnet-4.6", "claude-sonnet-4-6", 3],
	];

	it.each(aliased)(
		"github-copilot / %s resolves to the LiteLLM key %s",
		async (spelling, key, perM) => {
			const [row] = await priceWith(
				[
					usageRow({
						provider: "github-copilot",
						model: spelling,
						tokens: { input: M },
					}),
				],
				{ [key]: LITELLM_FIXTURE[key] as Record<string, unknown> },
			);
			expect(row?.notionalCost).toBeCloseTo(perM, 9);
			expect(row?.priceLabel).toBe(LABEL);
		},
	);

	// Ids are never rewritten: a spelling resolves only if the table has it or the alias table
	// lists it. Both ids below are real gateway ids whose twin key exists in the table.
	const notRewritten: [string, string, string][] = [
		[
			"github-copilot",
			"claude-opus-4.1",
			"dotted, but claude-opus-4-1 is not aliased",
		],
		["neon", "gpt-5-1", "dashed, but the first-party key is gpt-5.1"],
	];

	it.each(notRewritten)(
		"%s / %s stays unpriced (%s)",
		async (provider, model) => {
			const [row] = await priceWith([
				usageRow({ provider, model, tokens: { input: M } }),
			]);
			expect(row).toMatchObject({ notionalCost: 0, unpriced: true });
			expect(row).not.toHaveProperty("priceLabel");
		},
	);
});

describe("price: buckets without a published rate", () => {
	it("flags the row when a bucket with tokens has no rate (no cache-write rate)", async () => {
		const [row] = await priceWith([
			usageRow({
				provider: "amazon-bedrock",
				model: "amazon.nova-pro-v1:0",
				tokens: { input: 1000, cacheWrite: 500 },
			}),
		]);
		expect(row).toMatchObject({ notionalCost: 0, unpriced: true });
		expect(row?.tokens.cacheWrite).toBe(500);
	});

	it("flags the row when a bucket with tokens has no rate (no cache rates at all)", async () => {
		const [row] = await priceWith([
			usageRow({
				provider: "amazon-bedrock",
				model: "us.deepseek.r1-v1:0",
				tokens: { input: 1000, cacheRead: 500 },
			}),
		]);
		expect(row).toMatchObject({ notionalCost: 0, unpriced: true });
	});

	it("does not need a rate for a bucket with zero tokens", async () => {
		const [row] = await priceWith([
			usageRow({
				provider: "amazon-bedrock",
				model: "amazon.nova-pro-v1:0",
				tokens: { input: 1000, output: 1000, cacheRead: 1000, cacheWrite: 0 },
			}),
		]);
		expect(row?.unpriced).toBe(false);
		// 1000 x 8e-7 + 1000 x 3.2e-6 + 1000 x 2e-7
		expect(row?.notionalCost).toBeCloseTo(0.0042, 12);
	});

	it("accepts an explicit zero rate as a published rate", async () => {
		const [row] = await priceWith([
			usageRow({
				provider: "deepseek",
				model: "deepseek-chat",
				tokens: { input: 1000, cacheWrite: 1000 },
			}),
		]);
		expect(row?.unpriced).toBe(false);
		expect(row?.notionalCost).toBeCloseTo(1000 * 2.8e-7, 12);
	});
});

describe("price: the rate card each row carries (myusage-gow.51)", () => {
	const cardOf = async (
		provider: string,
		model: string,
		table: Record<string, Record<string, unknown>> = LITELLM_FIXTURE,
	) => {
		const [row] = await priceWith([usageRow({ provider, model })], table);
		return row?.rateCard;
	};

	it("gives the rates in USD per million tokens and the bare key that matched, for a provider with a rule", async () => {
		expect(await cardOf("anthropic", "claude-sonnet-4-5")).toEqual({
			provider: "anthropic",
			model: "claude-sonnet-4-5",
			rates: {
				input: 3,
				output: 15,
				cacheRead: 0.3,
				cacheWrite: 3.75,
				reasoning: null,
			},
			tableKey: "claude-sonnet-4-5",
			listPrice: false,
			overridden: false,
		});
	});

	it("names the prefixed key that matched, whether the rule's prefix is a bedrock_mantle/ or a gemini/ one", async () => {
		const mantle = await cardOf("amazon-bedrock", "openai.gpt-5.5");
		expect(mantle?.tableKey).toBe("bedrock_mantle/openai.gpt-5.5");
		expect(mantle?.rates).toEqual({
			input: 5.5,
			output: 33,
			cacheRead: 0.55,
			cacheWrite: null,
			reasoning: null,
		});
		const gemini = await cardOf("google", "gemini-robotics-er-2-preview");
		expect(gemini?.tableKey).toBe("gemini/gemini-robotics-er-2-preview");
		expect(gemini?.listPrice).toBe(false);
	});

	it("carries a reasoning rate of its own, and says none when the entry has none", async () => {
		expect(
			(await cardOf("google", "gemini-robotics-er-2-preview"))?.rates
				?.reasoning,
		).toBe(10);
		expect(
			(await cardOf("openai", "gpt-4o-mini"))?.rates?.reasoning,
		).toBeNull();
	});

	it("says a rate the entry does not have is null, so a response with tokens of that kind is the unpriced one", async () => {
		const [row] = await priceWith([
			usageRow({
				provider: "xai",
				model: "grok-4",
				tokens: { input: 1000, cacheWrite: 500 },
			}),
		]);
		expect(row?.unpriced).toBe(true);
		expect(row?.rateCard.rates).toMatchObject({
			input: 1.25,
			cacheRead: 0.2,
			cacheWrite: null,
		});
		expect(row?.rateCard.tableKey).toBe("xai/grok-4");
	});

	it("marks a first-party fallback as the list price, naming the maker's key", async () => {
		const card = await cardOf("github-copilot", "claude-opus-5");
		expect(card).toMatchObject({
			provider: "github-copilot",
			model: "claude-opus-5",
			tableKey: "claude-opus-5",
			listPrice: true,
			overridden: false,
		});
		expect(card?.rates).toMatchObject({ input: 5, output: 25 });
		expect((await cardOf("github-copilot", "gemini-3.6-flash"))?.tableKey).toBe(
			"gemini/gemini-3.6-flash",
		);
	});

	it("names the key an alias stands for, not the spelling the gateway used", async () => {
		const card = await cardOf("github-copilot", "claude-opus-4.7");
		expect(card?.tableKey).toBe("claude-opus-4-7");
		expect(card?.model).toBe("claude-opus-4.7");
		expect(card?.listPrice).toBe(true);
	});

	it("reports the first key in the rule's order when two keys match with the same rates, and that key's rates", async () => {
		// Bare first, then bedrock_mantle/: both list 0.07 and 0.2.
		expect(
			(await cardOf("amazon-bedrock", "openai.gpt-oss-safeguard-20b"))
				?.tableKey,
		).toBe("openai.gpt-oss-safeguard-20b");
		// The bare key lists a reasoning rate and the vertex_ai/ one omits it: the first one's show.
		const vertex = await cardOf("google-vertex", "gemini-3-flash-preview");
		expect(vertex?.tableKey).toBe("gemini-3-flash-preview");
		expect(vertex?.rates?.reasoning).toBe(3);
	});

	it("has no rate set and no key for a model nothing prices, but still says which model it is", async () => {
		expect(await cardOf("anthropic", "claude-sonnet-9-99")).toEqual({
			provider: "anthropic",
			model: "claude-sonnet-9-99",
			rates: null,
			tableKey: null,
			listPrice: false,
			overridden: false,
		});
	});

	it("has no rate set for a model whose matching first-party keys disagree, and none when the table could not be had", async () => {
		// Doctored: xAI also lists `gpt-5` (the real OpenAI entry) at another input rate.
		const [ambiguous] = await priceWith(
			[usageRow({ provider: "github-copilot", model: "gpt-5" })],
			{
				...LITELLM_FIXTURE,
				"xai/gpt-5": {
					...LITELLM_FIXTURE["gpt-5"],
					litellm_provider: "xai",
					input_cost_per_token: 2e-6,
				},
			},
		);
		expect(ambiguous?.rateCard).toMatchObject({ rates: null, tableKey: null });
		const [none] = await price([usageRow()], {
			cacheDir: await newCacheDir(),
			fetch: failingFetch(),
			warn: () => {},
		});
		expect(none?.rateCard).toMatchObject({ rates: null, tableKey: null });
	});

	it("gives every row of a model the same rates, and each model its own", async () => {
		const out = await priceWith([
			usageRow({ messageId: "a" }),
			usageRow({ messageId: "b", model: "claude-opus-5" }),
			usageRow({ messageId: "c" }),
		]);
		expect(out[0]?.rateCard).toEqual(out[2]?.rateCard);
		expect(out[0]?.rateCard.rates?.input).toBe(3);
		expect(out[1]?.rateCard.rates?.input).toBe(5);
	});
});

describe("createPricer: a later pass never goes to the network", () => {
	const rows = [usageRow({ tokens: { input: M } })];

	it("prices the first pass like price() and a later one with the same table, fetching once in all", async () => {
		const fetch = fakeFetch(LITELLM_FIXTURE);
		// A cache folder nothing can be written to (its parent is a file): only the table held in
		// memory survives.
		const blocker = join(await newCacheDir(), "blocker");
		await writeFile(blocker, "");
		const pricer = createPricer({
			cacheDir: join(blocker, "cache"),
			fetch,
			warn: () => {},
		});

		expect(await pricer.price(rows)).toMatchObject([
			{ notionalCost: 3, unpriced: false },
		]);
		for (let look = 0; look < 3; look++) {
			expect(await pricer.priceAgain(rows)).toMatchObject([
				{ notionalCost: 3, unpriced: false },
			]);
		}
		expect(fetch).toHaveBeenCalledTimes(1);
	});

	it("reports the rates of an overrides file edited since the first pass", async () => {
		const cacheDir = await newCacheDir();
		const pricer = createPricer({
			cacheDir,
			fetch: fakeFetch(LITELLM_FIXTURE),
			warn: () => {},
		});
		const input = (priced: Awaited<ReturnType<typeof pricer.price>>) =>
			priced[0]?.rateCard.rates?.input;

		const first = await pricer.price(rows);
		expect(input(first)).toBe(3);
		expect(first[0]?.rateCard.overridden).toBe(false);

		await writeFile(
			join(cacheDir, "price-overrides.json"),
			JSON.stringify({ "anthropic/claude-sonnet-4-5": { input: 1 } }),
		);
		const edited = await pricer.priceAgain(rows);
		expect(input(edited)).toBe(1);
		expect(edited[0]?.rateCard).toMatchObject({
			overridden: true,
			tableKey: "claude-sonnet-4-5",
		});
		expect(edited[0]?.notionalCost).toBeCloseTo(1, 9);
	});

	it("does not fetch on later passes when the first one found no table at all, and says nothing", async () => {
		const fetch = failingFetch();
		const warn = vi.fn();
		const pricer = createPricer({ cacheDir: await newCacheDir(), fetch, warn });

		expect(await pricer.price(rows)).toMatchObject([{ unpriced: true }]);
		const fetched = fetch.mock.calls.length;
		const warned = warn.mock.calls.length;
		expect(fetched).toBeGreaterThan(0);
		expect(warned).toBeGreaterThan(0);
		for (let look = 0; look < 3; look++) {
			expect(await pricer.priceAgain(rows)).toMatchObject([{ unpriced: true }]);
		}
		expect(fetch).toHaveBeenCalledTimes(fetched);
		expect(warn).toHaveBeenCalledTimes(warned);
	});

	it("prices later passes from the cache file when the first pass had no rows to price, whatever its age", async () => {
		const cacheDir = await newCacheDir();
		await price(rows, {
			cacheDir,
			fetch: fakeFetch(LITELLM_FIXTURE),
			warn: () => {},
		});
		const fetch = forbiddenFetch();
		const pricer = createPricer({ cacheDir, fetch, maxCacheAgeMs: -1 });

		expect(await pricer.price([])).toEqual([]);
		expect(await pricer.priceAgain(rows)).toMatchObject([
			{ notionalCost: 3, unpriced: false },
		]);
		expect(fetch).not.toHaveBeenCalled();
	});

	it("tells the first pass's trouble on stderr, and a later pass's (a bad overrides file) nowhere", async () => {
		const stderr = vi.spyOn(process.stderr, "write").mockReturnValue(true);
		try {
			const cacheDir = await newCacheDir();
			const pricer = createPricer({ cacheDir, fetch: failingFetch() });

			await pricer.price(rows);
			expect(stderr).toHaveBeenCalledTimes(1);
			await writeFile(join(cacheDir, "price-overrides.json"), "not json");
			expect(await pricer.priceAgain(rows)).toMatchObject([{ unpriced: true }]);
			expect(stderr).toHaveBeenCalledTimes(1);
		} finally {
			stderr.mockRestore();
		}
	});
});
