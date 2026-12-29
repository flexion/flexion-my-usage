import { describe, expect, it } from "vitest";
import {
	createLandingLatch,
	isPlainActivation,
	markedSection,
	sectionFromHash,
} from "./sectionInView";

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

	it("marks the chosen section whatever is in view, and whichever is marked", () => {
		expect(
			markedSection(
				ORDER,
				new Set(["overview", "daily-cost"]),
				"overview",
				"export",
			),
		).toBe("export");
		expect(markedSection(ORDER, new Set(), "by-model", "export")).toBe(
			"export",
		);
		expect(
			markedSection(ORDER, new Set(["export"]), "overview", "by-model"),
		).toBe("by-model");
	});

	it("follows what is in view when nothing is chosen", () => {
		expect(markedSection(ORDER, new Set(["by-model"]), "export", null)).toBe(
			"by-model",
		);
	});
});

describe("sectionFromHash", () => {
	it("names the section a #hash points at", () => {
		expect(sectionFromHash(ORDER, "#export")).toBe("export");
		expect(sectionFromHash(ORDER, "#daily-cost")).toBe("daily-cost");
	});

	it("names none for no hash, an unknown one, or one that only looks like a section", () => {
		expect(sectionFromHash(ORDER, "")).toBeNull();
		expect(sectionFromHash(ORDER, "#")).toBeNull();
		expect(sectionFromHash(ORDER, "#footer")).toBeNull();
		expect(sectionFromHash(ORDER, "#expor")).toBeNull();
		expect(sectionFromHash(ORDER, "export")).toBeNull();
	});
});

describe("createLandingLatch", () => {
	it("gives the landing section to the first taker only, whatever the hash still says", () => {
		const landing = createLandingLatch();
		expect(landing.take(ORDER, "#export")).toBe("export");
		expect(landing.take(ORDER, "#export")).toBeNull();
		expect(landing.take(ORDER, "#by-model")).toBeNull();
	});

	it("spends the first take even when the hash names no section", () => {
		const landing = createLandingLatch();
		expect(landing.take(ORDER, "")).toBeNull();
		expect(landing.take(ORDER, "#export")).toBeNull();
	});

	it("keeps each latch separate", () => {
		expect(createLandingLatch().take(ORDER, "#export")).toBe("export");
		expect(createLandingLatch().take(ORDER, "#export")).toBe("export");
	});
});

describe("isPlainActivation", () => {
	const plain = {
		button: 0,
		ctrlKey: false,
		metaKey: false,
		shiftKey: false,
		altKey: false,
		defaultPrevented: false,
	};

	it("follows a plain primary-button click, or the click an Enter makes", () => {
		expect(isPlainActivation(plain)).toBe(true);
	});

	it.each([
		["Ctrl", { ctrlKey: true }],
		["Cmd", { metaKey: true }],
		["Shift", { shiftKey: true }],
		["Alt", { altKey: true }],
		["a middle click", { button: 1 }],
		["a right click", { button: 2 }],
		["an already handled click", { defaultPrevented: true }],
	])("does not follow %s", (_name, change) => {
		expect(isPlainActivation({ ...plain, ...change })).toBe(false);
	});
});
