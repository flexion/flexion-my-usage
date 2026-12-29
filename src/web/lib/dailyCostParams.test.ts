import { describe, expect, it } from "vitest";
import {
	dayFromSearch,
	daySearch,
	metricFromSearch,
	metricSearch,
	shapeFromSearch,
	shapeSearch,
	stackFromSearch,
	stackSearch,
} from "./dailyCostParams";

describe("stackFromSearch", () => {
	it("reads each stack the card offers", () => {
		expect(stackFromSearch("?stack=none")).toBe("none");
		expect(stackFromSearch("?stack=model")).toBe("model");
		expect(stackFromSearch("?stack=source")).toBe("source");
	});

	it("is By model with no parameter, an empty one or one it does not know", () => {
		expect(stackFromSearch("")).toBe("model");
		expect(stackFromSearch("?stack=")).toBe("model");
		expect(stackFromSearch("?stack=nonesuch")).toBe("model");
		expect(stackFromSearch("?stack=SOURCE")).toBe("model");
		expect(stackFromSearch("?stack=constructor")).toBe("model");
	});

	it("finds it among other parameters", () => {
		expect(stackFromSearch("?window=7d&stack=source&day=2026-09-01")).toBe(
			"source",
		);
	});
});

describe("stackSearch", () => {
	it("sets the parameter", () => {
		expect(stackSearch("", "source")).toBe("?stack=source");
		expect(stackSearch("?stack=source", "none")).toBe("?stack=none");
	});

	it("writes nothing for the default, so the bare address stays bare", () => {
		expect(stackSearch("?stack=source", "model")).toBe("");
		expect(stackSearch("", "model")).toBe("");
	});

	it("keeps every other parameter", () => {
		expect(
			stackSearch("?window=7d&source=claude&shape=pie&day=2026-09-01", "none"),
		).toBe("?window=7d&source=claude&shape=pie&day=2026-09-01&stack=none");
		expect(stackSearch("?window=7d&stack=source&keep=1", "model")).toBe(
			"?window=7d&keep=1",
		);
	});
});

describe("shapeFromSearch", () => {
	it("reads Pie, and is Bars for anything else", () => {
		expect(shapeFromSearch("?shape=pie")).toBe("pie");
		expect(shapeFromSearch("?shape=bars")).toBe("bars");
		expect(shapeFromSearch("")).toBe("bars");
		expect(shapeFromSearch("?shape=donut")).toBe("bars");
	});
});

describe("shapeSearch", () => {
	it("sets Pie, and writes nothing for Bars", () => {
		expect(shapeSearch("", "pie")).toBe("?shape=pie");
		expect(shapeSearch("?shape=pie", "bars")).toBe("");
	});

	it("keeps every other parameter", () => {
		expect(shapeSearch("?window=30d&stack=source", "pie")).toBe(
			"?window=30d&stack=source&shape=pie",
		);
		expect(shapeSearch("?window=30d&shape=pie&stack=source", "bars")).toBe(
			"?window=30d&stack=source",
		);
	});
});

describe("metricFromSearch", () => {
	it("reads Tokens, and is Cost for anything else", () => {
		expect(metricFromSearch("?metric=tokens")).toBe("tokens");
		expect(metricFromSearch("?metric=cost")).toBe("cost");
		expect(metricFromSearch("")).toBe("cost");
		expect(metricFromSearch("?metric=dollars")).toBe("cost");
	});
});

describe("metricSearch", () => {
	it("sets Tokens, and writes nothing for Cost", () => {
		expect(metricSearch("", "tokens")).toBe("?metric=tokens");
		expect(metricSearch("?metric=tokens", "cost")).toBe("");
	});

	it("keeps every other parameter", () => {
		expect(metricSearch("?from=2026-09-01&to=2026-09-03", "tokens")).toBe(
			"?from=2026-09-01&to=2026-09-03&metric=tokens",
		);
		expect(metricSearch("?metric=tokens&source=codex", "cost")).toBe(
			"?source=codex",
		);
	});
});

describe("dayFromSearch", () => {
	it("reads a real day", () => {
		expect(dayFromSearch("?day=2026-09-01")).toBe("2026-09-01");
		expect(dayFromSearch("?window=7d&day=2024-02-29")).toBe("2024-02-29");
	});

	it("is null with no parameter, an empty one, or anything that is not a real YYYY-MM-DD", () => {
		expect(dayFromSearch("")).toBeNull();
		expect(dayFromSearch("?day=")).toBeNull();
		expect(dayFromSearch("?day=2026-02-30")).toBeNull();
		expect(dayFromSearch("?day=2026-13-01")).toBeNull();
		expect(dayFromSearch("?day=2026-9-1")).toBeNull();
		expect(dayFromSearch("?day=yesterday")).toBeNull();
		expect(dayFromSearch("?day=2026-09-01T00:00")).toBeNull();
		expect(dayFromSearch("?day=2025-02-29")).toBeNull();
	});
});

describe("daySearch", () => {
	it("sets the day, and drops the parameter for no day", () => {
		expect(daySearch("", "2026-09-01")).toBe("?day=2026-09-01");
		expect(daySearch("?day=2026-09-01", "2026-09-02")).toBe("?day=2026-09-02");
		expect(daySearch("?day=2026-09-01", null)).toBe("");
		expect(daySearch("", null)).toBe("");
	});

	it("keeps every other parameter", () => {
		expect(
			daySearch(
				"?window=7d&stack=source&shape=pie&metric=tokens&source=codex",
				"2026-09-01",
			),
		).toBe(
			"?window=7d&stack=source&shape=pie&metric=tokens&source=codex&day=2026-09-01",
		);
		expect(daySearch("?window=7d&day=2026-09-01&stack=none", null)).toBe(
			"?window=7d&stack=none",
		);
	});
});
