import { describe, expect, it } from "vitest";
import { isNarrow } from "./narrow";

describe("isNarrow", () => {
	it("calls 699 px narrow and 700 px not", () => {
		expect(isNarrow(699)).toBe(true);
		expect(isNarrow(700)).toBe(false);
	});

	it("calls a phone narrow and a desktop window not", () => {
		expect(isNarrow(375)).toBe(true);
		expect(isNarrow(1440)).toBe(false);
	});
});
