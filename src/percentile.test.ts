import { describe, expect, it } from "vitest";
import { percentile } from "./percentile.js";

describe("percentile", () => {
	it("interpolates linearly between the two nearest ranks of a sorted list", () => {
		const sorted = [1, 2, 3, 4];
		expect(percentile(sorted, 0)).toBe(1);
		expect(percentile(sorted, 0.5)).toBe(2.5);
		expect(percentile(sorted, 1)).toBe(4);
		expect(percentile([10], 0.9)).toBe(10);
		expect(percentile([1, 2, 3, 4], 0.95)).toBeCloseTo(3.85);
	});
});
