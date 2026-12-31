// The zone name the data route hands the page (myusage-gow.92): a name Intl can work with, or null.
import { describe, expect, it } from "vitest";
import { usableZoneName } from "./process-time-zone.js";

describe("usableZoneName", () => {
	it.each(["Asia/Tokyo", "Europe/Berlin", "UTC", "+09:00"])(
		"keeps %s, a name Intl resolves",
		(name) => {
			expect(usableZoneName(name)).toBe(name);
		},
	);

	it("is null when Node could not name the zone at all", () => {
		expect(usableZoneName(undefined)).toBeNull();
	});

	it.each(["Etc/Unknown", "Foo/Bar", ""])(
		"is null for %j, a name Intl rejects",
		(name) => {
			expect(usableZoneName(name)).toBeNull();
		},
	);
});
