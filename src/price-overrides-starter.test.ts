import { writeFile } from "node:fs/promises";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import {
	overrideKeyText,
	starterOverrides,
} from "./price-overrides-starter.js";
import {
	fakeFetch,
	LITELLM_FIXTURE,
	usageRow,
	useTempCacheDirs,
} from "./pricing.fixtures.js";
import { price } from "./pricing.js";
import {
	loadPriceOverrides,
	OVERRIDES_FILE_NAME,
	overrideKey,
} from "./pricing-overrides.js";

const newCacheDir = useTempCacheDirs();

const TWO_PROVIDERS = [
	{ provider: "gateway-a", model: "model-one" },
	{ provider: "gateway-b", model: 'team/odd"model-two' },
];

const KEY_A = overrideKey("gateway-a", "model-one");
const KEY_B = overrideKey("gateway-b", 'team/odd"model-two');

/** Replaces every `null` of a starter with `rate`, the way a person fills it in. */
const fillIn = (starter: string, rate: number) =>
	starter.replaceAll("null", String(rate));

describe("overrideKeyText", () => {
	it("is the provider, a slash, then the model id as recorded", () => {
		expect(overrideKeyText({ provider: "gateway-a", model: "model-one" })).toBe(
			"gateway-a/model-one",
		);
	});

	it("keeps slashes and quotes in the model id as they are", () => {
		expect(
			overrideKeyText({ provider: "gateway-a", model: 'team/odd"id' }),
		).toBe('gateway-a/team/odd"id');
	});
});

describe("starterOverrides", () => {
	it("holds one entry per unpriced model, keyed provider/model, with both rates null", () => {
		expect(JSON.parse(starterOverrides(TWO_PROVIDERS))).toEqual({
			"gateway-a/model-one": { input: null, output: null },
			'gateway-b/team/odd"model-two': { input: null, output: null },
		});
	});

	it("is spread over several lines so a person can edit it", () => {
		expect(starterOverrides(TWO_PROVIDERS).split("\n").length).toBeGreaterThan(
			TWO_PROVIDERS.length,
		);
	});

	it("survives a JSON.parse round trip when a model id contains slashes or quotes", () => {
		const models = [
			{ provider: "gateway-a", model: "team/sub/model-one" },
			{ provider: "gateway-b", model: 'odd"id\\with-escapes' },
		];
		const parsed = JSON.parse(starterOverrides(models));
		expect(Object.keys(parsed)).toEqual([
			"gateway-a/team/sub/model-one",
			'gateway-b/odd"id\\with-escapes',
		]);
	});
});

describe("the starter through the real overrides reader", () => {
	async function cacheDirWith(text: string): Promise<string> {
		const cacheDir = await newCacheDir();
		await writeFile(join(cacheDir, OVERRIDES_FILE_NAME), text);
		return cacheDir;
	}

	it("is refused unchanged, with one warning naming the first unfilled rate, so nothing is priced by accident", async () => {
		const cacheDir = await cacheDirWith(starterOverrides(TWO_PROVIDERS));
		const warnings: string[] = [];
		const overrides = await loadPriceOverrides(cacheDir, (m) =>
			warnings.push(m),
		);
		expect(overrides.size).toBe(0);
		expect(warnings).toHaveLength(1);
		expect(warnings[0]).toContain('"gateway-a/model-one".input');
		expect(warnings[0]).not.toContain("output");
	});

	it("loads with no warning once filled in, and overrides exactly those provider and model pairs", async () => {
		const cacheDir = await cacheDirWith(
			fillIn(starterOverrides(TWO_PROVIDERS), 2),
		);
		const warnings: string[] = [];
		const overrides = await loadPriceOverrides(cacheDir, (m) =>
			warnings.push(m),
		);
		expect(warnings).toEqual([]);
		expect([...overrides.keys()].sort()).toEqual([KEY_A, KEY_B].sort());
	});

	it("is refused with one warning naming the output rate when only the input is filled in", async () => {
		const cacheDir = await cacheDirWith(
			starterOverrides(TWO_PROVIDERS).replace(/"input": null/g, '"input": 2'),
		);
		const warnings: string[] = [];
		const overrides = await loadPriceOverrides(cacheDir, (m) =>
			warnings.push(m),
		);
		expect(overrides.size).toBe(0);
		expect(warnings).toHaveLength(1);
		expect(warnings[0]).toContain('"gateway-a/model-one".output');
	});

	describe("pricing a window's rows", () => {
		const M = 1_000_000;
		const rows = () => [
			usageRow({
				provider: "gateway-a",
				model: "model-one",
				tokens: { input: M },
			}),
			usageRow({
				provider: "gateway-b",
				model: 'team/odd"model-two',
				tokens: { input: M },
			}),
			// The provider of one and the model of the other: a match on either half alone
			// would wrongly price it.
			usageRow({
				provider: "gateway-a",
				model: 'team/odd"model-two',
				tokens: { input: M },
			}),
		];
		const priceWith = async (text: string) => {
			const warnings: string[] = [];
			const priced = await price(rows(), {
				cacheDir: await cacheDirWith(text),
				fetch: fakeFetch(LITELLM_FIXTURE),
				warn: (m) => warnings.push(m),
			});
			return { priced, warnings };
		};

		it("a filled-in starter prices a row of each model, hard key included, and leaves a third unpriced", async () => {
			const { priced, warnings } = await priceWith(
				fillIn(starterOverrides(TWO_PROVIDERS), 2),
			);
			expect(warnings).toEqual([]);
			expect(priced.map((row) => row.unpriced)).toEqual([false, false, true]);
			expect(priced[0]?.notionalCost).toBeCloseTo(2, 9);
			expect(priced[1]?.notionalCost).toBeCloseTo(2, 9);
			expect(priced[2]?.notionalCost).toBe(0);
		});

		it("an unfilled starter prices nothing", async () => {
			const { priced, warnings } = await priceWith(
				starterOverrides(TWO_PROVIDERS),
			);
			expect(warnings).toHaveLength(1);
			expect(priced.map((row) => row.unpriced)).toEqual([true, true, true]);
		});
	});
});
