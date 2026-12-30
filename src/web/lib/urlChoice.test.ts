import { describe, expect, it } from "vitest";
import {
	choiceFromSearch,
	distFromSearch,
	distSearch,
	rankFromSearch,
	rankSearch,
	withParam,
} from "./urlChoice";

describe("choiceFromSearch", () => {
	const SIZES = ["small", "large"] as const;

	it("reads a parameter that is one of the allowed values", () => {
		expect(choiceFromSearch("?size=large", "size", SIZES, "small")).toBe(
			"large",
		);
		expect(
			choiceFromSearch("?window=7d&size=large&x=1", "size", SIZES, "small"),
		).toBe("large");
	});

	it("answers the fallback for a missing, empty, unknown or differently cased value", () => {
		expect(choiceFromSearch("", "size", SIZES, "small")).toBe("small");
		expect(choiceFromSearch("?size=", "size", SIZES, "small")).toBe("small");
		expect(choiceFromSearch("?size=huge", "size", SIZES, "small")).toBe(
			"small",
		);
		expect(choiceFromSearch("?size=LARGE", "size", SIZES, "small")).toBe(
			"small",
		);
		expect(choiceFromSearch("?size=constructor", "size", SIZES, "small")).toBe(
			"small",
		);
	});
});

describe("withParam", () => {
	it("sets a parameter, replacing the one already there", () => {
		expect(withParam("", "a", "1")).toBe("?a=1");
		expect(withParam("?a=1", "a", "2")).toBe("?a=2");
	});

	it("removes a parameter for null, and is empty when none are left", () => {
		expect(withParam("?a=1", "a", null)).toBe("");
		expect(withParam("", "a", null)).toBe("");
		expect(withParam("?a=1&b=2", "a", null)).toBe("?b=2");
	});

	it("keeps every other parameter as it was, in order", () => {
		expect(withParam("?window=7d&source=claude&keep=1", "rank", "tokens")).toBe(
			"?window=7d&source=claude&keep=1&rank=tokens",
		);
		expect(withParam("?window=7d&rank=tokens&keep=1", "rank", "cost")).toBe(
			"?window=7d&rank=cost&keep=1",
		);
	});
});

describe("rankFromSearch", () => {
	it("reads each measure the By Model table ranks by", () => {
		expect(rankFromSearch("?rank=cost")).toBe("cost");
		expect(rankFromSearch("?rank=tokens")).toBe("tokens");
		expect(rankFromSearch("?rank=responses")).toBe("responses");
	});

	it("is cost with no parameter, an empty one or one it does not know", () => {
		expect(rankFromSearch("")).toBe("cost");
		expect(rankFromSearch("?rank=")).toBe("cost");
		expect(rankFromSearch("?rank=bogus")).toBe("cost");
		expect(rankFromSearch("?rank=Tokens")).toBe("cost");
	});

	it("finds it among other parameters", () => {
		expect(rankFromSearch("?window=7d&rank=responses&source=claude")).toBe(
			"responses",
		);
	});
});

describe("rankSearch", () => {
	it("sets the parameter", () => {
		expect(rankSearch("", "tokens")).toBe("?rank=tokens");
		expect(rankSearch("?rank=tokens", "responses")).toBe("?rank=responses");
	});

	it("writes nothing for the default, so the bare address stays bare", () => {
		expect(rankSearch("?rank=tokens", "cost")).toBe("");
		expect(rankSearch("", "cost")).toBe("");
	});

	it("keeps every other parameter", () => {
		expect(
			rankSearch("?window=7d&source=claude&dist=tokens&keep=1", "tokens"),
		).toBe("?window=7d&source=claude&dist=tokens&keep=1&rank=tokens");
		expect(rankSearch("?window=7d&rank=tokens&keep=1", "cost")).toBe(
			"?window=7d&keep=1",
		);
	});
});

describe("distFromSearch", () => {
	it("reads Tokens, and is Cost for anything else", () => {
		expect(distFromSearch("?dist=tokens")).toBe("tokens");
		expect(distFromSearch("?dist=cost")).toBe("cost");
		expect(distFromSearch("")).toBe("cost");
		expect(distFromSearch("?dist=")).toBe("cost");
		expect(distFromSearch("?dist=bogus")).toBe("cost");
		expect(distFromSearch("?dist=responses")).toBe("cost");
	});

	it("is its own parameter, apart from the Daily Cost card's metric", () => {
		expect(distFromSearch("?metric=tokens")).toBe("cost");
		expect(distFromSearch("?metric=tokens&dist=tokens")).toBe("tokens");
	});
});

describe("distSearch", () => {
	it("sets the parameter for Tokens and drops it for the default", () => {
		expect(distSearch("", "tokens")).toBe("?dist=tokens");
		expect(distSearch("?dist=tokens", "cost")).toBe("");
		expect(distSearch("", "cost")).toBe("");
	});

	it("keeps every other parameter", () => {
		expect(distSearch("?window=7d&rank=tokens&metric=tokens", "tokens")).toBe(
			"?window=7d&rank=tokens&metric=tokens&dist=tokens",
		);
		expect(distSearch("?window=7d&dist=tokens&keep=1", "cost")).toBe(
			"?window=7d&keep=1",
		);
	});
});
