// The browser entry point: mounts App with the real fetch, file save, timer and tab visibility.
// Wiring only - excluded from the coverage gate as a humble object (vitest.config.ts) and held
// branch-free by scripts/branch-guard.ts, the same way src/index.ts is on the Node side.
import { StrictMode } from "react";
import { createRoot } from "react-dom/client";
import type { WindowSelection } from "../usage-window";
import { App } from "./App";
import { loadDayResponses, loadUsage, loadVersion } from "./api";
import type { PollEnv } from "./lib/livePolling";
import { saveFile } from "./saveFile";
import "./index.css";

const load = (window: WindowSelection, source: string | null) =>
	loadUsage((url) => fetch(url), window, source);

const loadDay = (day: string, source: string | null) =>
	loadDayResponses((url) => fetch(url), day, source);

// Live refresh's checks (see lib/livePolling.ts): the page's own timer and tab visibility.
const live = {
	loadVersion: () => loadVersion((url) => fetch(url)),
	env: {
		every: (run, ms) => {
			const timer = setInterval(run, ms);
			return () => clearInterval(timer);
		},
		hidden: () => document.hidden,
		onVisibilityChange: (listener) => {
			document.addEventListener("visibilitychange", listener);
			return () => document.removeEventListener("visibilitychange", listener);
		},
	} satisfies PollEnv,
};

createRoot(document.getElementById("root") as HTMLElement).render(
	<StrictMode>
		<App load={load} loadDay={loadDay} save={saveFile} live={live} />
	</StrictMode>,
);
