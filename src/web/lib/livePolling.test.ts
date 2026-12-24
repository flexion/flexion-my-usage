// startPolling is the schedule behind live refresh (myusage-gow.28): check every minute while
// the tab is visible, nothing while it is hidden, and one check straight away on coming back.
// Driven by a hand-turned PollEnv, so the minute and the tab switch are plain calls.
import { describe, expect, it } from "vitest";
import { POLL_INTERVAL_MS, startPolling } from "./livePolling";
import { fakePollEnv } from "./livePolling.fixtures.js";

function counting() {
	const calls = { n: 0 };
	return { calls, check: () => void calls.n++ };
}

describe("POLL_INTERVAL_MS", () => {
	it("is one minute", () => {
		expect(POLL_INTERVAL_MS).toBe(60_000);
	});
});

describe("startPolling", () => {
	it("checks once per period, on the minute, not at once: the page has just loaded", () => {
		const fake = fakePollEnv();
		const { calls, check } = counting();
		startPolling(fake.env, check);
		expect(fake.scheduled()).toEqual([60_000]);
		expect(calls.n).toBe(0);
		fake.tick();
		expect(calls.n).toBe(1);
		fake.tick();
		fake.tick();
		expect(calls.n).toBe(3);
	});

	it("takes another period when given one", () => {
		const fake = fakePollEnv();
		startPolling(fake.env, () => {}, 5_000);
		expect(fake.scheduled()).toEqual([5_000]);
	});

	it("schedules nothing while the tab is hidden, and checks nothing", () => {
		const fake = fakePollEnv(true);
		const { calls, check } = counting();
		startPolling(fake.env, check);
		expect(fake.scheduled()).toEqual([]);
		fake.tick();
		expect(calls.n).toBe(0);
	});

	it("pauses when the tab is hidden: the interval is cancelled, not merely ignored", () => {
		const fake = fakePollEnv();
		const { calls, check } = counting();
		startPolling(fake.env, check);
		fake.setHidden(true);
		expect(fake.scheduled()).toEqual([]);
		fake.tick();
		expect(calls.n).toBe(0);
	});

	it("resumes with an immediate check when the tab is visible again, then on the minute", () => {
		const fake = fakePollEnv();
		const { calls, check } = counting();
		startPolling(fake.env, check);
		fake.setHidden(true);
		fake.setHidden(false);
		expect(calls.n).toBe(1);
		expect(fake.scheduled()).toEqual([60_000]);
		fake.tick();
		expect(calls.n).toBe(2);
	});

	it("starting hidden and then shown checks at once and schedules", () => {
		const fake = fakePollEnv(true);
		const { calls, check } = counting();
		startPolling(fake.env, check);
		fake.setHidden(false);
		expect(calls.n).toBe(1);
		expect(fake.scheduled()).toEqual([60_000]);
	});

	it("a second 'visible' with no 'hidden' between does not stack a timer or check again", () => {
		const fake = fakePollEnv();
		const { calls, check } = counting();
		startPolling(fake.env, check);
		fake.setHidden(false);
		fake.setHidden(false);
		expect(calls.n).toBe(0);
		expect(fake.scheduled()).toEqual([60_000]);
	});

	it("a second 'hidden' with no 'visible' between is harmless", () => {
		const fake = fakePollEnv();
		startPolling(fake.env, () => {});
		fake.setHidden(true);
		fake.setHidden(true);
		expect(fake.scheduled()).toEqual([]);
	});

	it("stop cancels the interval and detaches the listener, whether visible or hidden", () => {
		const visible = fakePollEnv();
		const { calls, check } = counting();
		const stop = startPolling(visible.env, check);
		expect(visible.listeners()).toBe(1);
		stop();
		expect(visible.scheduled()).toEqual([]);
		expect(visible.listeners()).toBe(0);
		visible.setHidden(false);
		visible.tick();
		expect(calls.n).toBe(0);

		const hidden = fakePollEnv(true);
		const stopHidden = startPolling(hidden.env, check);
		stopHidden();
		expect(hidden.listeners()).toBe(0);
		expect(hidden.scheduled()).toEqual([]);
	});

	it("stop after the tab went hidden and back leaves nothing behind", () => {
		const fake = fakePollEnv();
		const stop = startPolling(fake.env, () => {});
		fake.setHidden(true);
		fake.setHidden(false);
		stop();
		expect(fake.scheduled()).toEqual([]);
		expect(fake.listeners()).toBe(0);
	});
});
