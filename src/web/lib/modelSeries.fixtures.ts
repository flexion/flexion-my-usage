// Test support for the model drawer (myusage-gow.39): a five-day window, 30 Aug to 3 Sep (so the
// month boundary shows on the axis), in which four models (two of them Sonnet versions, one
// family) each have a daily pattern of their own and the window's day totals match none of them,
// so a drawer that drew the window's days or another model's days is told from a right one. The
// window's totals are $17.25, 1,870 tokens and 15 responses. Shared by the series helper's, the
// drawer's and the section's tests.
import type { DayBucket, ModelTotals } from "../../usage-payload";

/** The window's days, oldest first. */
export const DAYS = [
	"2026-08-30",
	"2026-08-31",
	"2026-09-01",
	"2026-09-02",
	"2026-09-03",
];

/** One model's figures on one day: cost, tokens, responses. `totals`'s `over` adds the rate marks. */
export type Figures = [cost: number, tokens: number, responses: number];

export function totals(
	model: string,
	[notionalCost, tokens, responses]: Figures,
	over: Partial<ModelTotals> = {},
): ModelTotals {
	return {
		provider: "p",
		model,
		notionalCost,
		tokens,
		unpricedTokens: 0,
		responses,
		...over,
	};
}

/** A day holding `models`, its own totals summed from them. */
export function bucket(date: string, models: ModelTotals[]): DayBucket {
	return {
		day: date,
		// Keyed as the data route keys it (provider, NUL, model), which is not modelKey's text.
		byModel: Object.fromEntries(
			models.map((m) => [`${m.provider}\u0000${m.model}`, m]),
		),
		bySource: {},
		notionalCost: models.reduce((sum, m) => sum + m.notionalCost, 0),
		tokens: models.reduce((sum, m) => sum + m.tokens, 0),
		responses: models.reduce((sum, m) => sum + m.responses, 0),
		tokenBuckets: {
			input: 0,
			output: 0,
			reasoning: 0,
			cacheRead: 0,
			cacheWrite: 0,
		},
	};
}

/** What each model did on each day of DAYS; null is a day the model has no entry on at all. */
const OPUS: (Figures | null)[] = [
	[1, 100, 1],
	null,
	[4, 400, 2],
	null,
	[2, 200, 1],
];
// Heaviest by cost is 31 Aug, the earlier of two equal days; by tokens it is 2 Sep.
const HAIKU: (Figures | null)[] = [
	[0.25, 25, 1],
	[3, 300, 2],
	null,
	[3, 500, 2],
	[0.25, 25, 1],
];
const SONNET_4_5: (Figures | null)[] = [
	[0.5, 50, 1],
	null,
	[1, 100, 1],
	null,
	null,
];
// Together with SONNET_4_5 the family peaks on 30 Aug ($1.25, 110 tokens), a day neither version
// peaks on (4.5 on 1 Sep, 4 on 31 Aug), so a heaviest day found per version would be wrong.
const SONNET_4: (Figures | null)[] = [
	[0.75, 60, 1],
	[1, 70, 1],
	null,
	[0.5, 40, 1],
	null,
];

export const MODELS: Record<string, (Figures | null)[]> = {
	"claude-opus-4-1": OPUS,
	"claude-haiku-4-5": HAIKU,
	"claude-sonnet-4-5": SONNET_4_5,
	"claude-sonnet-4": SONNET_4,
};

/** The window: every model on the days it has an entry for. */
export const WINDOW: DayBucket[] = DAYS.map((date, i) =>
	bucket(
		date,
		Object.entries(MODELS).flatMap(([model, figures]) => {
			const f = figures[i];
			return f ? [totals(model, f)] : [];
		}),
	),
);
