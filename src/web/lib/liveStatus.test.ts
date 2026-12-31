// The line shown in place of "Updated ..." once the my-usage process can no longer be reached
// (myusage-gow.87). Pure: a count of failed checks in a row and the time of the first, text out.
import { describe, expect, it } from "vitest";
import { unreachableText } from "./liveStatus";

const AT_1403 = new Date(2026, 2, 15, 14, 3, 27).getTime();
const AT_0905 = new Date(2026, 2, 15, 9, 5, 0).getTime();

describe("unreachableText", () => {
	it.each([0, 1])("says nothing after %d failed check(s) in a row", (count) => {
		expect(unreachableText(count, AT_1403)).toBeNull();
	});

	it("says nothing for a count below zero", () => {
		expect(unreachableText(-1, AT_1403)).toBeNull();
	});

	it("names the time of the first failure and what to do, at two failed checks", () => {
		expect(unreachableText(2, AT_1403)).toBe(
			"Can't reach my-usage since 14:03 - the numbers are from before. Run my-usage again and open the address it prints.",
		);
	});

	it("reads the same however many checks have failed since", () => {
		expect(unreachableText(30, AT_1403)).toBe(unreachableText(2, AT_1403));
	});

	it("pads the hour and the minute to two digits", () => {
		expect(unreachableText(2, AT_0905)).toContain("since 09:05 - ");
	});
});
