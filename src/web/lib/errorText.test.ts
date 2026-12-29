import { describe, expect, it } from "vitest";
import { errorText } from "./errorText";

describe("errorText", () => {
	it("an Error's message, or anything else as text", () => {
		expect(errorText(new Error("boom"))).toBe("boom");
		expect(errorText("plain")).toBe("plain");
		expect(errorText(null)).toBe("null");
	});
});
