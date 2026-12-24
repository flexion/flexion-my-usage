// The "updated ..." line's wording (myusage-gow.28): how long ago the page last took in usage,
// as a person would say it. Pure: milliseconds in, text out.
import { describe, expect, it } from "vitest";
import { updatedText } from "./updatedAge";

const SECOND = 1_000;
const MINUTE = 60 * SECOND;
const HOUR = 60 * MINUTE;
const DAY = 24 * HOUR;

describe("updatedText", () => {
	it.each([
		[0, "Updated just now"],
		[SECOND, "Updated just now"],
		[59 * SECOND + 999, "Updated just now"],
		[MINUTE, "Updated 1 minute ago"],
		[MINUTE + 59 * SECOND, "Updated 1 minute ago"],
		[2 * MINUTE, "Updated 2 minutes ago"],
		[59 * MINUTE + 59 * SECOND, "Updated 59 minutes ago"],
		[HOUR, "Updated 1 hour ago"],
		[HOUR + 59 * MINUTE, "Updated 1 hour ago"],
		[2 * HOUR, "Updated 2 hours ago"],
		[23 * HOUR + 59 * MINUTE, "Updated 23 hours ago"],
		[DAY, "Updated 1 day ago"],
		[3 * DAY, "Updated 3 days ago"],
	])("%d ms -> %s", (elapsed, expected) => {
		expect(updatedText(elapsed)).toBe(expected);
	});

	it("reads a clock that stepped back (negative elapsed time) as just now, never as a negative age", () => {
		expect(updatedText(-5 * MINUTE)).toBe("Updated just now");
	});
});
