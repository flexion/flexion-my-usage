import { mkdir, writeFile } from "node:fs/promises";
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
} from "./pricing-overrides.js";

const newCacheDir = useTempCacheDirs();

const TWO_PROVIDERS = [
	{ provider: "gateway-a", model: "model-one" },
	{ provider: "gateway-b", model: "model-two" },
];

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
		const text = starterOverrides(TWO_PROVIDERS);
		expect(text).toBeDefined();
		expect(JSON.parse(text as string)).toEqual({
			"gateway-a/model-one": { input: null, output: null },
			"gateway-b/model-two": { input: null, output: null },
		});
	});

	it("is spread over several lines so a person can edit it", () => {
		expect(
			(starterOverrides(TWO_PROVIDERS) as string).split("\n").length,
		).toBeGreaterThan(TWO_PROVIDERS.length);
	});

	it("survives a JSON.parse round trip when a model id contains slashes or quotes", () => {
		const models = [
			{ provider: "gateway-a", model: "team/sub/model-one" },
			{ provider: "gateway-b", model: 'odd"id\\with-escapes' },
		];
		const parsed = JSON.parse(starterOverrides(models) as string);
		expect(Object.keys(parsed)).toEqual(models.map(overrideKeyText));
	});

	it("gives no block when there are no models", () => {
		expect(starterOverrides([])).toBeUndefined();
	});
});

describe("the starter through the real overrides reader", () => {
	async function cacheDirWith(text: string): Promise<string> {
		const cacheDir = await newCacheDir();
		await mkdir(cacheDir, { recursive: true });
		await writeFile(join(cacheDir, OVERRIDES_FILE_NAME), text);
		return cacheDir;
	}

	it("is refused unchanged, with one warning naming the first unfilled rate, so nothing is priced by accident", async () => {
		const cacheDir = await cacheDirWith(
			starterOverrides(TWO_PROVIDERS) as string,
		);
		const warnings: string[] = [];
		const overrides = await loadPriceOverrides(cacheDir, (m) =>
			warnings.push(m),
		);
		expect(overrides.size).toBe(0);
		expect(warnings).toHaveLength(1);
		expect(warnings[0]).toContain("gateway-a/model-one");
		expect(warnings[0]).toContain("input");
	});

	it("loads with no warning once filled in, and overrides exactly those provider and model pairs", async () => {
		const cacheDir = await cacheDirWith(
			fillIn(starterOverrides(TWO_PROVIDERS) as string, 2),
		);
		const warnings: string[] = [];
		const overrides = await loadPriceOverrides(cacheDir, (m) =>
			warnings.push(m),
		);
		expect(warnings).toEqual([]);
		expect([...overrides.keys()].sort()).toEqual([
			"gateway-a\u0000model-one",
			"gateway-b\u0000model-two",
		]);
		expect(overrides.get("gateway-a\u0000model-one")).toEqual({
			input: 2 / 1_000_000,
			output: 2 / 1_000_000,
		});
	});

	it("a filled-in starter for two providers prices a row of each and leaves a third model unpriced", async () => {
		const M = 1_000_000;
		const cacheDir = await cacheDirWith(
			fillIn(starterOverrides(TWO_PROVIDERS) as string, 2),
		);
		const warnings: string[] = [];
		const priced = await price(
			[
				usageRow({
					provider: "gateway-a",
					model: "model-one",
					tokens: { input: M },
				}),
				usageRow({
					provider: "gateway-b",
					model: "model-two",
					tokens: { input: M },
				}),
				usageRow({
					provider: "gateway-c",
					model: "model-three",
					tokens: { input: M },
				}),
			],
			{
				cacheDir,
				fetch: fakeFetch(LITELLM_FIXTURE),
				warn: (m) => warnings.push(m),
			},
		);
		expect(warnings).toEqual([]);
		expect(priced.map((row) => row.unpriced)).toEqual([false, false, true]);
		expect(priced[0]?.notionalCost).toBeCloseTo(2, 9);
		expect(priced[1]?.notionalCost).toBeCloseTo(2, 9);
		expect(priced[2]?.notionalCost).toBe(0);
	});
});
