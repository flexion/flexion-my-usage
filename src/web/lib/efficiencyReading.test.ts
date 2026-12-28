import { describe, expect, it } from "vitest";
import {
	cacheHitReading,
	HEAVY_INPUT_TOKENS,
	inputReading,
	WELL_CACHED_RATE,
	WORTH_CHECKING_RATE,
} from "./efficiencyReading";

describe("cacheHitReading", () => {
	it("names the thresholds as 90% and 70%", () => {
		expect(WELL_CACHED_RATE).toBe(0.9);
		expect(WORTH_CHECKING_RATE).toBe(0.7);
	});

	it("reads most input came from the cache at exactly 90%, and above", () => {
		const exactly = cacheHitReading(0.9);
		expect(exactly?.text).toBe("most input came from the cache");
		expect(exactly?.tone).toBe("good");
		expect(cacheHitReading(1)).toEqual(exactly);
	});

	it("reads some input was re-sent at full price at exactly 70%, up to just under 90%", () => {
		const exactly = cacheHitReading(0.7);
		expect(exactly?.text).toBe("some input was re-sent at full price");
		expect(exactly?.tone).toBe("neutral");
		expect(cacheHitReading(0.8999)).toEqual(exactly);
	});

	it("reads low below 70%, down to 0%, which is a measurement", () => {
		const low = cacheHitReading(0.6999);
		expect(low?.text).toBe("low: most input was billed at the full rate");
		expect(low?.tone).toBe("alert");
		expect(cacheHitReading(0)).toEqual(low);
	});

	it("has no reading for a rate that could not be measured", () => {
		expect(cacheHitReading(null)).toBeNull();
	});
});

describe("inputReading", () => {
	it("names the heavy threshold as 20,000 tokens", () => {
		expect(HEAVY_INPUT_TOKENS).toBe(20_000);
	});

	it("is not heavy at exactly 20,000 tokens, or below", () => {
		expect(inputReading(20_000)).toBeNull();
		expect(inputReading(0)).toBeNull();
	});

	it("is heavy at 20,001 tokens, and above", () => {
		const heavy = inputReading(20_001);
		expect(heavy?.text).toBe("heavy: every response carries a large context");
		expect(heavy?.tone).toBe("alert");
		expect(inputReading(1_000_000)).toEqual(heavy);
	});
});
