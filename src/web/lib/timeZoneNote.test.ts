// The line under the title that says which time zone the days follow (myusage-gow.92). Pure: two
// zone names and a moment in, the note or nothing out. Whether the two zones are "the same" is a
// question about their offsets at that moment, not about their names.
import { describe, expect, it } from "vitest";
import { timeZoneNote } from "./timeZoneNote";

const JANUARY = new Date("2026-01-15T12:00:00Z");
const JULY = new Date("2026-07-15T12:00:00Z");

describe("timeZoneNote", () => {
	it("names both zones when the browser is at another offset than the server", () => {
		expect(timeZoneNote("Europe/Berlin", "Asia/Tokyo", JANUARY)).toBe(
			"Days are counted in Europe/Berlin time; times show in the browser's zone, Asia/Tokyo.",
		);
	});

	it("says nothing for two zones with different names at one offset (Berlin and Paris)", () => {
		expect(
			timeZoneNote("Europe/Berlin", "Europe/Paris", JANUARY),
		).toBeUndefined();
		expect(timeZoneNote("Europe/Berlin", "Europe/Paris", JULY)).toBeUndefined();
	});

	it("says nothing for the same zone", () => {
		expect(timeZoneNote("Asia/Tokyo", "Asia/Tokyo", JANUARY)).toBeUndefined();
	});

	it("compares the offsets at the moment given: London and a zone fixed on UTC agree in winter and part in summer time", () => {
		expect(
			timeZoneNote("Europe/London", "Africa/Abidjan", JANUARY),
		).toBeUndefined();
		expect(timeZoneNote("Europe/London", "Africa/Abidjan", JULY)).toBe(
			"Days are counted in Europe/London time; times show in the browser's zone, Africa/Abidjan.",
		);
	});

	it("tells zones apart by their minutes, not only their hours (Kolkata is at +5:30, Karachi at +5:00)", () => {
		expect(timeZoneNote("Asia/Kolkata", "Asia/Karachi", JANUARY)).toBe(
			"Days are counted in Asia/Kolkata time; times show in the browser's zone, Asia/Karachi.",
		);
	});

	it("treats UTC and a zone on UTC at that moment as the same", () => {
		expect(timeZoneNote("UTC", "Europe/London", JANUARY)).toBeUndefined();
	});

	it("says nothing, and does not throw, for a server zone this browser does not know", () => {
		expect(timeZoneNote("Foo/Bar", "Asia/Tokyo", JANUARY)).toBeUndefined();
		expect(timeZoneNote("Etc/Unknown", "Asia/Tokyo", JANUARY)).toBeUndefined();
	});

	it("says nothing, and does not throw, for a browser zone this browser does not know", () => {
		expect(timeZoneNote("Europe/Berlin", "Foo/Bar", JANUARY)).toBeUndefined();
		expect(
			timeZoneNote("Europe/Berlin", "Etc/Unknown", JANUARY),
		).toBeUndefined();
	});

	it("says nothing when the server named no zone (null, or an older server that sends none)", () => {
		expect(timeZoneNote(null, "Asia/Tokyo", JANUARY)).toBeUndefined();
		expect(timeZoneNote(undefined, "Asia/Tokyo", JANUARY)).toBeUndefined();
	});

	it("says nothing, and does not throw, when the browser reports no zone of its own (undefined or null)", () => {
		expect(timeZoneNote("Europe/Berlin", undefined, JANUARY)).toBeUndefined();
		expect(timeZoneNote("Europe/Berlin", null, JANUARY)).toBeUndefined();
	});
});
