// The line shown in place of "Updated ..." once the my-usage process can no longer be reached
// (myusage-gow.87). Pure: a count of failed checks in a row and the time of the first, text out.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { unreachableText } from "./liveStatus";

// The time is the machine's local one, so each test pins a zone that is not UTC and puts the
// ambient one back (see sessions.test.ts). The offset check fails every test if the pin is ignored.
beforeEach(() => {
	vi.stubEnv("TZ", "America/New_York");
	// 15 March 2026 is summer time in New York: four hours behind UTC.
	expect(new Date(2026, 2, 15, 12).getTimezoneOffset()).toBe(240);
});
afterEach(() => {
	vi.unstubAllEnvs();
});

// Built when called, after the zone is pinned.
const at1403 = () => new Date(2026, 2, 15, 14, 3, 27).getTime();
const at0905 = () => new Date(2026, 2, 15, 9, 5, 0).getTime();

describe("unreachableText", () => {
	it.each([0, 1])("says nothing after %d failed check(s) in a row", (count) => {
		expect(unreachableText(count, at1403())).toBeNull();
	});

	it("names the time of the first failure and what to do, at two failed checks", () => {
		expect(unreachableText(2, at1403())).toBe(
			"Can't reach my-usage since 14:03 - the numbers are from before. Run my-usage again and open the address it prints.",
		);
	});

	it("reads the same however many checks have failed since", () => {
		expect(unreachableText(30, at1403())).toBe(unreachableText(2, at1403()));
	});

	it("shows the local time, not UTC", () => {
		// 18:03 UTC is 14:03 in New York.
		expect(unreachableText(2, Date.UTC(2026, 2, 15, 18, 3))).toContain(
			"since 14:03 - ",
		);
	});

	it("pads the hour and the minute to two digits", () => {
		expect(unreachableText(2, at0905())).toContain("since 09:05 - ");
	});
});
