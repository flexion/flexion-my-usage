import { describe, expect, it } from "vitest";
import { markedSection } from "./sectionInView";

const ORDER = ["overview", "daily-cost", "by-model", "export"];

describe("markedSection", () => {
	it("marks the only section in view", () => {
		expect(markedSection(ORDER, new Set(["by-model"]), "overview")).toBe(
			"by-model",
		);
	});

	it("of several in view, marks the one nearest the top, whatever order they were reported in", () => {
		expect(
			markedSection(
				ORDER,
				new Set(["export", "by-model", "daily-cost"]),
				"export",
			),
		).toBe("daily-cost");
		expect(
			markedSection(
				ORDER,
				new Set(["daily-cost", "by-model", "export"]),
				"export",
			),
		).toBe("daily-cost");
	});

	it("keeps the section already marked when none is in view", () => {
		expect(markedSection(ORDER, new Set(), "by-model")).toBe("by-model");
		expect(markedSection(ORDER, new Set(), "export")).toBe("export");
	});

	it("ignores an id that is not one of the sections", () => {
		expect(markedSection(ORDER, new Set(["footer"]), "daily-cost")).toBe(
			"daily-cost",
		);
		expect(
			markedSection(ORDER, new Set(["footer", "export"]), "overview"),
		).toBe("export");
	});
});
