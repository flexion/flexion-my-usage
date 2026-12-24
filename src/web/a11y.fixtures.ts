// Test support for the accessibility checks (myusage-gow.26): an axe-core run over a rendered
// subtree, and a payload with enough in it that every section draws its populated state.
//
// What axe can't do here: `color-contrast` needs real layout and computed styles, which jsdom
// doesn't have, so that rule is switched off and text contrast is checked as arithmetic on the
// CSS tokens instead (lib/contrast.ts and its test).
import axe from "axe-core";
import { expect } from "vitest";
import type { DayBucket, UsagePayload } from "../usage-payload";

/**
 * Every axe violation under `root`, one readable line each ("rule: what's wrong [selector]"),
 * so a failing test names the element. Empty means clean.
 */
async function axeViolations(
	root: Element,
	{ wholePage = false }: { wholePage?: boolean } = {},
): Promise<string[]> {
	const results = await axe.run(root, {
		rules: {
			"color-contrast": { enabled: false },
			// A fragment under test is not a whole page: landmarks and the page title are the
			// whole-page tests' business (see a11y.test.tsx), not each section's.
			region: { enabled: wholePage },
		},
	});
	return results.violations.flatMap((violation) =>
		violation.nodes.map(
			(node) =>
				`${violation.id}: ${violation.help} [${node.target.join(" ")}] ${node.html}`,
		),
	);
}

const NO_BUCKETS = {
	input: 0,
	output: 0,
	reasoning: 0,
	cacheRead: 0,
	cacheWrite: 0,
};

function day(
	date: string,
	models: { model: string; cost: number; tokens: number; unpriced?: number }[],
): DayBucket {
	const byModel: DayBucket["byModel"] = {};
	for (const m of models) {
		byModel[`p/${m.model}`] = {
			provider: "p",
			model: m.model,
			notionalCost: m.cost,
			tokens: m.tokens,
			unpricedTokens: m.unpriced ?? 0,
			responses: 2,
			...(m.model === "claude-opus-4-1" ? { overridden: true as const } : {}),
		};
	}
	const tokens = models.reduce((n, m) => n + m.tokens, 0);
	const notionalCost = models.reduce((n, m) => n + m.cost, 0);
	return {
		day: date,
		byModel,
		bySource:
			models.length === 0
				? {}
				: {
						claude: {
							notionalCost: notionalCost / 2,
							tokens: tokens / 2,
							responses: models.length,
						},
						opencode: {
							notionalCost: notionalCost / 2,
							tokens: tokens / 2,
							responses: models.length,
						},
					},
		notionalCost,
		tokens,
		responses: models.length * 2,
		tokenBuckets:
			models.length === 0 ? NO_BUCKETS : { ...NO_BUCKETS, input: tokens },
	};
}

/**
 * A window with every section populated: two Claude versions in one family (so the By model row
 * has a toggle), a model with no rate, a local price override, two sources, a quiet day, a
 * session, skills, tool calls and latency.
 */
export const FULL_PAYLOAD: UsagePayload = {
	days: [
		day("2026-09-01", [
			{ model: "claude-opus-4-1", cost: 1.25, tokens: 400 },
			{ model: "claude-opus-4-5", cost: 2.5, tokens: 900 },
			{ model: "mystery-1", cost: 0, tokens: 300, unpriced: 300 },
		]),
		day("2026-09-02", []),
		day("2026-09-03", [{ model: "claude-opus-4-5", cost: 4, tokens: 1500 }]),
	],
	previous: { notionalCost: 5, tokens: 2000, responses: 10 },
	efficiency: {
		responses: 10,
		input: 1000,
		output: 600,
		reasoning: 100,
		reasoningReportedOutput: 600,
		reasoningReportedResponses: 10,
		cacheRead: 3000,
		cacheWrite: 200,
		toolReportingResponses: 10,
		toolUsingResponses: 6,
		toolCalls: [
			{ tool: "Read", calls: 12 },
			{ tool: "Edit", calls: 5 },
		],
	},
	skills: {
		reportingResponses: 10,
		bySkill: [
			{ skill: "pdf", invocations: 2, responses: 3, notionalCost: 0.5 },
		],
	},
	latency: {
		sources: [
			{ source: "claude", responses: 8, timed: 8 },
			{ source: "opencode", responses: 2, timed: 0 },
		],
		byModel: [
			{
				provider: "p",
				model: "claude-opus-4-5",
				responses: 8,
				p50: 2_500,
				p95: 3_800,
				p99: 3_970,
			},
		],
	},
	projects: [
		{
			project: "/home/me/code/app",
			responses: 8,
			tokens: 2800,
			notionalCost: 7.75,
		},
		{ project: "unknown", responses: 2, tokens: 300, notionalCost: 0 },
	],
	sessions: [
		{
			sessionId: "ses_main",
			source: "claude",
			project: "/home/me/code/app",
			start: new Date(2026, 8, 1, 9, 5).toISOString(),
			responses: 6,
			tokens: 2800,
			notionalCost: 7.75,
			models: [
				{
					provider: "p",
					model: "claude-opus-4-5",
					responses: 4,
					tokens: 2400,
					unpricedTokens: 0,
					notionalCost: 6.5,
				},
				{
					provider: "p",
					model: "claude-opus-4-1",
					responses: 2,
					tokens: 400,
					unpricedTokens: 0,
					notionalCost: 1.25,
				},
			],
		},
	],
	breakdown: [
		{
			day: "2026-09-01",
			source: "claude",
			provider: "p",
			model: "claude-opus-4-5",
			responses: 2,
			input: 100,
			output: 240,
			cacheRead: 300,
			cacheWrite: 0,
			reasoning: 60,
			notionalCost: 2.5,
		},
	],
	sources: ["claude", "opencode"],
	planMonthlyPrice: 20,
	skipped: { skipped: 1, total: 3 },
};

/**
 * Fails, naming each offending element, when axe finds a violation under `root`. Importing
 * vitest here is also what marks this file test-only for the fixtures guard (a `.tsx` test
 * referencing it is not something that guard reads).
 */
export async function expectNoAxeViolations(
	root: Element,
	options: { wholePage?: boolean } = {},
): Promise<void> {
	expect(await axeViolations(root, options)).toEqual([]);
}
