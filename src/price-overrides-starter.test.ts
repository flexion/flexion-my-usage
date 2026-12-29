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

type Entries = Record<string, Record<string, number | null>>;

/** Sets the given fields on every entry of a starter, the way a person edits the file. */
const edit = (starter: string, fields: Record<string, number>) =>
	JSON.stringify(
		Object.fromEntries(
			Object.entries(JSON.parse(starter) as Entries).map(([key, entry]) => [
				key,
				{ ...entry, ...fields },
			]),
		),
		null,
		2,
	);

/** Fills `input` and `output` of every entry with `rate`. */
const fillIn = (starter: string, rate: number) =>
	edit(starter, { input: rate, output: rate });

/**
 * Fills in as the page says to: `input` and `output`, plus `cacheRead` and `cacheWrite` for a
 * model whose responses used cache tokens.
 */
const fillInWithCache = (starter: string, rate: number) =>
	edit(starter, {
		input: rate,
		output: rate,
		cacheRead: rate,
		cacheWrite: rate,
	});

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
			edit(starterOverrides(TWO_PROVIDERS), { input: 2 }),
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
		/** Rows of the first model carrying each kind of cache token, then both models with both. */
		const cacheRows = () => [
			usageRow({
				provider: "gateway-a",
				model: "model-one",
				tokens: { input: M },
			}),
			usageRow({
				provider: "gateway-a",
				model: "model-one",
				tokens: { input: M, cacheRead: M },
			}),
			usageRow({
				provider: "gateway-a",
				model: "model-one",
				tokens: { input: M, cacheWrite: M },
			}),
			usageRow({
				provider: "gateway-b",
				model: 'team/odd"model-two',
				tokens: { input: M, cacheRead: M, cacheWrite: M },
			}),
			usageRow({
				provider: "gateway-a",
				model: 'team/odd"model-two',
				tokens: { input: M, cacheRead: M },
			}),
		];
		const priceWith = async (
			text: string,
			priceRows: ReturnType<typeof rows> = rows(),
		) => {
			const warnings: string[] = [];
			const priced = await price(priceRows, {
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

		it("a starter filled in as the page says, with cacheRead and cacheWrite added, also prices the model's rows that carry cache tokens", async () => {
			const { priced, warnings } = await priceWith(
				fillInWithCache(starterOverrides(TWO_PROVIDERS), 2),
				cacheRows(),
			);
			expect(warnings).toEqual([]);
			expect(priced.map((row) => row.unpriced)).toEqual([
				false,
				false,
				false,
				false,
				true,
			]);
			expect(priced.map((row) => row.notionalCost)).toEqual([
				expect.closeTo(2, 9),
				expect.closeTo(4, 9),
				expect.closeTo(4, 9),
				expect.closeTo(6, 9),
				0,
			]);
		});

		it("with only input and output filled in, a row with cache tokens stays unpriced, without a warning, which is why the page says to add the cache rates", async () => {
			const { priced, warnings } = await priceWith(
				fillIn(starterOverrides(TWO_PROVIDERS), 2),
				cacheRows(),
			);
			expect(warnings).toEqual([]);
			expect(priced.map((row) => row.unpriced)).toEqual([
				false,
				true,
				true,
				true,
				true,
			]);
		});

		it("the reader refuses a null cacheRead or cacheWrite, so the starter does not offer them", async () => {
			const warnings: string[] = [];
			const overrides = await loadPriceOverrides(
				await cacheDirWith(
					JSON.stringify({
						"gateway-a/model-one": {
							input: 2,
							output: 2,
							cacheRead: null,
							cacheWrite: null,
						},
					}),
				),
				(m) => warnings.push(m),
			);
			expect(overrides.size).toBe(0);
			expect(warnings).toHaveLength(1);
			expect(warnings[0]).toContain('"gateway-a/model-one".cacheRead');
			for (const entry of Object.values(
				JSON.parse(starterOverrides(TWO_PROVIDERS)) as Entries,
			))
				expect(Object.keys(entry)).toEqual(["input", "output"]);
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
