// The list-price mark (myusage-gow.58), end to end through the real pricing: the same model id is
// priced under a provider with no rule of its own, under its maker's own provider, and under a
// no-rule provider with a local override, then aggregated. A mark keyed on the provider's name,
// or set on every model, cannot satisfy all three.
import { writeFile } from "node:fs/promises";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { aggregateWindow, tabulate } from "./aggregate.js";
import {
	fakeFetch,
	LITELLM_FIXTURE,
	usageRow,
	useTempCacheDirs,
} from "./pricing.fixtures.js";
import { price } from "./pricing.js";
import { OVERRIDES_FILE_NAME } from "./pricing-overrides.js";

const newCacheDir = useTempCacheDirs();

const M = 1_000_000;
const MODEL = "claude-sonnet-4-5";

async function marks() {
	const cacheDir = await newCacheDir();
	await writeFile(
		join(cacheDir, OVERRIDES_FILE_NAME),
		JSON.stringify({ [`my-own-gateway/${MODEL}`]: { input: 2, output: 4 } }),
	);
	const priced = await price(
		[
			usageRow({
				source: "claude",
				provider: "my-gateway",
				model: MODEL,
				tokens: { input: M },
			}),
			usageRow({
				source: "codex",
				provider: "anthropic",
				model: MODEL,
				tokens: { input: M },
			}),
			usageRow({
				source: "codex",
				provider: "my-own-gateway",
				model: MODEL,
				tokens: { input: M },
			}),
		],
		{ cacheDir, fetch: fakeFetch(LITELLM_FIXTURE), warn: () => {} },
	);
	const { days } = aggregateWindow(
		tabulate(priced),
		3,
		new Date("2026-09-02T12:00:00Z"),
		null,
	);
	const series = days.flatMap((day) => Object.values(day.byModel));
	return Object.fromEntries(
		series.map((s) => [
			s.provider,
			{ listPriced: s.listPriced, overridden: s.overridden },
		]),
	);
}

describe("the list-price mark, from the real pricing", () => {
	it("marks the no-rule provider's model list price, its maker's own provider's not at all, and an override as override only", async () => {
		expect(await marks()).toEqual({
			"my-gateway": { listPriced: true, overridden: undefined },
			anthropic: { listPriced: undefined, overridden: undefined },
			"my-own-gateway": { listPriced: undefined, overridden: true },
		});
	});

	it("follows the source filter: one provider's model under two sources, only one of them list-priced", async () => {
		// gpt-5 has no cache-write rate, so the codex response (cache-write tokens only) goes
		// unpriced and carries no list-price mark, while the claude response (input tokens) is
		// priced at the maker's list. A mark computed over all the model's rows would show on
		// every look; this one shows only where a list-priced response is on show.
		const cacheDir = await newCacheDir();
		const priced = await price(
			[
				usageRow({
					source: "claude",
					provider: "my-gateway",
					model: "gpt-5",
					tokens: { input: M },
				}),
				usageRow({
					source: "codex",
					provider: "my-gateway",
					model: "gpt-5",
					tokens: { cacheWrite: M },
				}),
			],
			{ cacheDir, fetch: fakeFetch(LITELLM_FIXTURE), warn: () => {} },
		);
		const table = tabulate(priced);
		const look = (source: string | null) => {
			const { days } = aggregateWindow(
				table,
				3,
				new Date("2026-09-02T12:00:00Z"),
				source,
			);
			const [series] = days.flatMap((day) => Object.values(day.byModel));
			return {
				listPriced: series?.listPriced,
				unpricedTokens: series?.unpricedTokens,
			};
		};
		expect(look(null)).toEqual({ listPriced: true, unpricedTokens: M });
		expect(look("claude")).toEqual({ listPriced: true, unpricedTokens: 0 });
		expect(look("codex")).toEqual({ listPriced: undefined, unpricedTokens: M });
	});
});
