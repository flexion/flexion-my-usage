import { describe, expect, it } from "vitest";
import { MONEY_AXIS_WIDTH } from "./chartTheme";

describe("MONEY_AXIS_WIDTH", () => {
	it("is at least the 84 px the hosted dashboard gives its money axis, wide enough for $123,456.78", () => {
		expect(MONEY_AXIS_WIDTH).toBeGreaterThanOrEqual(84);
	});
});
