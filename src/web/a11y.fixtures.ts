// Test support for the accessibility checks (myusage-gow.26): an axe-core run over a rendered
// subtree, and a payload with enough in it that every section draws its populated state.
//
// What axe can't do here: `color-contrast` needs real layout and computed styles, which jsdom
// doesn't have, so that rule is switched off and text contrast is checked as arithmetic on the
// CSS tokens instead (lib/contrast.fixtures.ts and web-theme.test.ts).
import axe from "axe-core";
import { expect } from "vitest";
import type { DayBucket, UsagePayload } from "../usage-payload";
import { cacheLatency } from "./lib/latency.fixtures.js";

/**
 * What jsdom lacks that an axe rule needs. Without `elementFromPoint`, `aria-hidden-focus` (a
 * focusable element inside aria-hidden content, WCAG 4.1.2) throws inside axe and reports
 * "incomplete" instead of a verdict; a null hit-test is the honest answer in a page with no
 * layout, and is all that rule's modal check asks for.
 */
function polyfillForAxe(): void {
	if (typeof document.elementFromPoint !== "function") {
		document.elementFromPoint = () => null;
	}
}

/**
 * Every axe violation under `root`, one readable line each ("rule: what's wrong [selector]"), so
 * a failing test names the element, plus a line for each rule that errored out instead of giving
 * a verdict (axe files those under `incomplete` with an `error-occurred` check, so a rule that
 * can't run in jsdom would otherwise pass silently). Empty means clean.
 */
async function axeViolations(root: Element): Promise<string[]> {
	polyfillForAxe();
	const results = await axe.run(root, {
		rules: {
			// Needs real layout and computed styles, which jsdom doesn't have; contrast is checked
			// as arithmetic on the CSS tokens instead (lib/contrast.fixtures.ts, web-theme.test.ts).
			"color-contrast": { enabled: false },
			// Detects icon-font ligatures by drawing text on a canvas, which jsdom doesn't have
			// (getContext is null). The one thing it would check - a control's accessible name
			// starting with its visible text - has a behavior test (a11y.test.tsx, "keyboard").
			"label-content-name-mismatch": { enabled: false },
		},
	});
	const errored = results.incomplete.flatMap((rule) =>
		rule.nodes
			.filter((node) =>
				[...node.any, ...node.all, ...node.none].some(
					(check) => check.id === "error-occurred",
				),
			)
			.map(
				(node) =>
					`${rule.id}: did not run (error-occurred) [${node.target.join(" ")}]`,
			),
	);
	const violations = results.violations.flatMap((violation) =>
		violation.nodes.map(
			(node) =>
				`${violation.id}: ${violation.help} [${node.target.join(" ")}] ${node.html}`,
		),
	);
	return [...violations, ...errored];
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
	toolDays: [
		{ day: "2026-09-01", toolReportingResponses: 6, toolUsingResponses: 4 },
		{ day: "2026-09-02", toolReportingResponses: 0, toolUsingResponses: 0 },
		{ day: "2026-09-03", toolReportingResponses: 2, toolUsingResponses: 1 },
	],
	previous: { notionalCost: 5, tokens: 2000, responses: 10 },
	// One model that rose (opus-4-5), one that fell (opus-4-1), one with no
	// cost in either window (the unpriced one, a dash), so the By model table draws each kind.
	previousByModel: [
		{
			provider: "p",
			model: "claude-opus-4-1",
			notionalCost: 3,
			tokens: 900,
			responses: 4,
		},
		{
			provider: "p",
			model: "claude-opus-4-5",
			notionalCost: 2,
			tokens: 1100,
			responses: 6,
		},
	],
	// The two priced models' rates, and their tokens over their priced responses. Both Opus
	// versions fold into one family row, so the By Model table draws a cost bar under that row and
	// one under each version when it is opened (myusage-gow.52); the unpriced model has none.
	rates: [
		{
			provider: "p",
			model: "claude-opus-4-1",
			rates: {
				input: 5,
				output: 25,
				cacheRead: 0.5,
				cacheWrite: 6.25,
				reasoning: null,
			},
			tableKey: "claude-opus-4-1",
			listPrice: false,
			overridden: false,
		},
		{
			provider: "p",
			model: "claude-opus-4-5",
			rates: {
				input: 5,
				output: 25,
				cacheRead: 0.5,
				cacheWrite: 6.25,
				reasoning: null,
			},
			tableKey: "claude-opus-4-5",
			listPrice: false,
			overridden: false,
		},
	],
	pricedTokens: [
		{
			provider: "p",
			model: "claude-opus-4-1",
			input: 150_000,
			output: 20_000,
			reasoning: 0,
			cacheRead: 200_000,
			cacheWrite: 0,
		},
		{
			provider: "p",
			model: "claude-opus-4-5",
			input: 300_000,
			output: 100_000,
			reasoning: 0,
			cacheRead: 1_000_000,
			cacheWrite: 50_000,
		},
	],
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
		overall: { responses: 8, p50: 2_500, p95: 3_800, p99: 3_970 },
		buckets: [0, 5, 3, 0, 0, 0, 0],
		byCacheBehavior: cacheLatency({
			none: { responses: 2, p50: 2_000, p95: 2_900, p99: 2_980 },
			hit: { responses: 4, p50: 2_500, p95: 3_700, p99: 3_940 },
			miss: { responses: 2, p50: 3_000, p95: 3_800, p99: 3_960 },
		}),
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
			end: new Date(2026, 8, 1, 11, 42).toISOString(),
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
	sessionCount: 1,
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
			unpricedTokens: 0,
		},
	],
	sources: ["claude", "opencode"],
	planMonthlyPrice: 20,
	skipped: { skipped: 1, total: 3 },
	oldestDays: {},
	timeZone: "UTC",
	reading: {
		newest: { claude: "2026-09-23T14:00:00.000Z" },
		skipped: 1,
		total: 3,
	},
};

/**
 * Fails, naming each offending element, when axe finds a violation under `root` or a rule could
 * not run. Importing vitest here is also what marks this file test-only for the fixtures guard (a
 * `.tsx` test referencing it is not something that guard reads).
 */
export async function expectNoAxeViolations(root: Element): Promise<void> {
	expect(await axeViolations(root)).toEqual([]);
}
