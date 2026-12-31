// @vitest-environment jsdom
// Proves the page declares its own icon, inline. The build copies no public folder
// (`publicDir: false`), so a link to "/favicon.ico" or "./icon.svg" would name a file the server
// does not hold and each load would still be answered 404. Only a data URI makes no request.
import { describe, expect, it } from "vitest";
import html from "./index.html?raw";

const icons = [
	...new DOMParser()
		.parseFromString(html, "text/html")
		.querySelectorAll('link[rel~="icon"]'),
];
const href = icons[0]?.getAttribute("href") ?? "";
const PREFIX = "data:image/svg+xml,";
const svgText = decodeURIComponent(href.slice(PREFIX.length));

describe("src/web/index.html icon", () => {
	it("carries exactly one icon link, of type image/svg+xml", () => {
		expect(icons).toHaveLength(1);
		expect(icons[0]?.getAttribute("type")).toBe("image/svg+xml");
	});

	it("points at an inline data:image/svg+xml URI, not a file the build does not hold", () => {
		expect(href.startsWith(PREFIX)).toBe(true);
		// A browser reads a raw "#" as the start of a URL fragment and drops the rest of the image.
		expect(new URL(href).hash).toBe("");
	});

	it("decodes to one root svg element with a viewBox", () => {
		const doc = new DOMParser().parseFromString(svgText, "image/svg+xml");
		expect(doc.querySelector("parsererror")).toBeNull();
		expect(doc.documentElement.localName).toBe("svg");
		// Without the SVG namespace a browser does not render the image.
		expect(doc.documentElement.namespaceURI).toBe("http://www.w3.org/2000/svg");
		expect(doc.documentElement.getAttribute("viewBox")).toMatch(/\S/);
		expect(doc.querySelectorAll("svg")).toHaveLength(1);
	});

	it("holds no script, no external href and no url() reference", () => {
		expect(svgText).not.toMatch(/<script/i);
		expect(svgText).not.toMatch(/\bhref\s*=/i);
		expect(svgText).not.toMatch(/url\(/i);
		expect(svgText).not.toMatch(/https?:\/\/(?!www\.w3\.org\/2000\/svg)/i);
	});

	it("is under 1,024 bytes once decoded", () => {
		expect(svgText.length).toBeGreaterThan(0);
		expect(new TextEncoder().encode(svgText).length).toBeLessThan(1024);
	});
});
