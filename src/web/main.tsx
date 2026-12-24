// The browser entry point: mounts App with the real fetch and file save. Wiring only - excluded from the
// coverage gate as a humble object (vitest.config.ts) and held branch-free by
// scripts/branch-guard.ts, the same way src/index.ts is on the Node side.
import { StrictMode } from "react";
import { createRoot } from "react-dom/client";
import type { WindowSelection } from "../usage-window";
import { App } from "./App";
import { loadUsage } from "./api";
import { saveFile } from "./saveFile";
import "./index.css";

const load = (window: WindowSelection, source: string | null) =>
	loadUsage((url) => fetch(url), window, source);

createRoot(document.getElementById("root") as HTMLElement).render(
	<StrictMode>
		<App load={load} save={saveFile} />
	</StrictMode>,
);
