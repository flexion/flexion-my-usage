// Child process for src/performance.test.ts (myusage-gow.29): renders the page on a year of heavy
// usage in jsdom, outside vitest, and prints how long the first render took. Run as
// `node --import tsx <this file> <the payload fixture>` with NODE_ENV=production and
// TSX_TSCONFIG_PATH pointing at src/web/tsconfig.json (the page's own JSX settings).
//
// A process of its own, for two reasons. Beside it there is no coverage instrumentation: v8
// coverage slows this render by more than half again, and a budget measured through it would say
// more about the gate than about the page. And React runs as it ships: NODE_ENV=production is the
// build vite makes, without the development build's per-component bookkeeping, which is most of
// what a render costs there. (React's `act`, which needs the development build, is not used; the
// page is given a turn of the event loop at a time and watched.)
import { pathToFileURL } from "node:url";
import { JSDOM } from "jsdom";

const dom = new JSDOM("<!doctype html><html><body></body></html>", {
	url: "http://localhost/?window=custom&from=2025-06-16&to=2026-06-15",
	pretendToBeVisual: true,
});
// What vitest's jsdom environment does: the window's own globals become this process's.
for (const key of Object.getOwnPropertyNames(dom.window)) {
	if (key in globalThis) continue;
	Object.defineProperty(globalThis, key, {
		configurable: true,
		writable: true,
		value: dom.window[key],
	});
}

const { createElement } = await import("react");
const { createRoot } = await import("react-dom/client");
const { App } = await import("../web/App.tsx");
const { loadUsage } = await import("../web/api.ts");
// The payload fixture is named by the test that runs this, so the test is what vouches for it.
const { heavyYearPayload } = await import(pathToFileURL(process.argv[2]).href);

const body = JSON.stringify(heavyYearPayload());
const load = (window, source) =>
	loadUsage(async () => new Response(body), window, source);

const root = createRoot(
	document.body.appendChild(document.createElement("div")),
);
const turn = () => new Promise((resolve) => setTimeout(resolve, 0));
const daily = () => document.querySelector('section[aria-label="Daily Cost"]');

const started = performance.now();
root.render(
	createElement(App, {
		load,
		save: () => {},
		now: () => new Date(2026, 5, 15, 13),
	}),
);
// The payload arrives after the mount; wait for the section it draws, a turn at a time.
while (daily() === null) await turn();
// Interactive: a control answers. Switching the chart to tokens redraws its biggest section.
const tokens = [...(daily()?.querySelectorAll("button") ?? [])].find(
	(button) => button.textContent === "Tokens",
);
tokens?.dispatchEvent(new dom.window.MouseEvent("click", { bubbles: true }));
await turn();
const ms = performance.now() - started;

const redrawn = document.querySelector('section[aria-label="Daily Tokens"]');
process.stdout.write(
	`${JSON.stringify({
		ms,
		sections: document.querySelectorAll("section").length,
		// What was drawn, not just what was announced: one filled area per model's stack.
		areas: redrawn?.querySelectorAll(".recharts-area-area").length ?? 0,
		chart:
			redrawn?.querySelector('[role="img"]')?.getAttribute("aria-label") ??
			null,
	})}\n`,
);
process.exit(0);
