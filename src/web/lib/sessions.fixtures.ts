// Test support for the Sessions ordering (myusage-gow.54): the one set of sessions the lib and the
// section tests both sort, so the two cannot drift apart.
import type { SessionTotals } from "../../usage-payload";

const day = (d: number, hour = 9) => new Date(2026, 8, d, hour).toISOString();

const session = (
	sessionId: string,
	over: Partial<SessionTotals>,
): SessionTotals => ({
	sessionId,
	source: "claude",
	project: "/w/a/lib",
	start: day(1),
	responses: 1,
	tokens: 1,
	notionalCost: 0,
	models: [
		{
			provider: "p",
			model: "alpha",
			responses: 1,
			tokens: 1,
			unpricedTokens: 0,
			notionalCost: 0,
		},
	],
	// A session's end is its start unless a test says otherwise (one response).
	end: over.end ?? over.start ?? day(1),
	...over,
});

/**
 * Five sessions in the order the data route sends them, costliest first. Every column ranks them
 * differently, and none is another's reverse. a5 and s3 start at the same moment, a5 and s2 share
 * a project and 100 tokens, s3 and s4 share 20 responses, and the costliest, s1, is the oldest. The
 * ids are no tie-break: s3 and s2 come before a5, though a5 sorts first A to Z.
 */
export const SORTABLE_SESSIONS: SessionTotals[] = [
	session("s1", {
		source: "codex",
		project: "/w/zed/app",
		start: day(1),
		responses: 10,
		tokens: 500,
		notionalCost: 50,
	}),
	session("s2", {
		source: "claude",
		project: "/w/a/lib",
		start: day(20),
		responses: 30,
		tokens: 100,
		notionalCost: 40,
	}),
	session("s3", {
		source: "opencode",
		project: "/z/b/mid",
		start: day(15),
		responses: 20,
		tokens: 900,
		notionalCost: 30,
	}),
	session("s4", {
		source: "claude",
		project: "unknown",
		start: day(5),
		responses: 20,
		tokens: 300,
		notionalCost: 20,
	}),
	session("a5", {
		source: "codex",
		project: "/w/a/lib",
		start: day(15),
		responses: 5,
		tokens: 100,
		notionalCost: 10,
	}),
];
