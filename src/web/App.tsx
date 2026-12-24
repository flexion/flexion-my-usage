// The page: fetch the usage payload for the chosen time window (kept in the URL, see
// useWindowParam), then lay out the ported sections - KPI row, daily chart, per-model table - in
// the forked dashboard's per-person page order.
import { useEffect, useState } from "react";
import {
	periodTotals,
	type SkippedDatabases,
	type UsagePayload,
	unpricedModels,
} from "../usage-payload";
import { type UsageWindow, WINDOW_OPTIONS, windowLabel } from "../usage-window";
import { MeasureToggle } from "./components/MeasureToggle";
import { SectionNav } from "./components/SectionNav";
import { SkeletonChart, SkeletonKpiRow } from "./components/Skeleton";
import { csvFilename } from "./lib/csv";
import { modelLabeler, rankModels } from "./lib/modelStacks";
import { useScrollToHash } from "./lib/useScrollToHash";
import { useWindowParam } from "./lib/useWindowParam";
import { SECTION_IDS, SECTION_SCROLL_MARGIN } from "./sections";
import { DailyCostSection } from "./views/DailyCostSection";
import { DistributionSection } from "./views/DistributionSection";
import { EfficiencySection } from "./views/EfficiencySection";
import { ExportSection } from "./views/ExportSection";
import { LatencySection } from "./views/LatencySection";
import { ModelTableSection } from "./views/ModelTableSection";
import { ProjectsSection } from "./views/ProjectsSection";
import { SessionsSection } from "./views/SessionsSection";
import { SkillsSection } from "./views/SkillsSection";
import { UnpricedSection } from "./views/UnpricedSection";
import { UsageKpis } from "./views/UsageKpis";

type State =
	| { status: "loading" }
	| { status: "error"; message: string }
	| { status: "ready"; payload: UsagePayload };

/** An Error's own message, or anything else as text. */
export function errorText(error: unknown): string {
	return error instanceof Error ? error.message : String(error);
}

/**
 * Names how many discovered databases failed to read, or nothing when none did. Count-only on
 * purpose: which database failed, and why, already went to the terminal, and a failed database
 * contributes no rows, so there is nothing to flag per day.
 */
function SkipNote({ skipped }: { skipped: SkippedDatabases }) {
	if (skipped.skipped === 0) return null;
	return (
		<p
			role="status"
			style={{
				margin: 0,
				padding: "0.625rem 0.875rem",
				background: "var(--color-warning-bg)",
				border: "1px solid var(--color-warning)",
				borderRadius: "var(--radius-lg)",
				fontSize: "0.8125rem",
			}}
		>
			{skipped.skipped} of {skipped.total} databases could not be read - see
			terminal for details.
		</p>
	);
}

function Dashboard({
	payload,
	window,
	save,
}: {
	payload: UsagePayload;
	window: UsageWindow;
	save: (filename: string, text: string) => void;
}) {
	const {
		days,
		previous,
		efficiency,
		skills,
		latency,
		projects,
		sessions,
		breakdown,
		skipped,
	} = payload;
	const labelFor = modelLabeler(days);
	return (
		<>
			<SectionNav />
			<SkipNote skipped={skipped} />
			<div
				id={SECTION_IDS.overview}
				style={{ scrollMarginTop: SECTION_SCROLL_MARGIN }}
			>
				<UsageKpis
					totals={periodTotals(days)}
					previous={previous}
					previousDays={days.length}
					planMonthlyPrice={payload.planMonthlyPrice}
					windowLabel={windowLabel(window)}
				/>
			</div>
			<DailyCostSection
				days={days}
				labelFor={labelFor}
				windowLabel={windowLabel(window)}
			/>
			<DistributionSection days={days} windowLabel={windowLabel(window)} />
			<ModelTableSection
				models={rankModels(days)}
				labelFor={labelFor}
				windowLabel={windowLabel(window)}
			/>
			<UnpricedSection models={unpricedModels(days)} labelFor={labelFor} />
			<ProjectsSection projects={projects} windowLabel={windowLabel(window)} />
			<SessionsSection
				sessions={sessions}
				labelFor={labelFor}
				windowLabel={windowLabel(window)}
			/>
			<EfficiencySection mix={efficiency} windowLabel={windowLabel(window)} />
			<SkillsSection
				skills={skills}
				totalResponses={efficiency.responses}
				windowLabel={windowLabel(window)}
			/>
			<LatencySection
				latency={latency}
				labelFor={labelFor}
				windowLabel={windowLabel(window)}
			/>
			<ExportSection
				rows={breakdown}
				filename={csvFilename(window, days)}
				windowLabel={windowLabel(window)}
				save={save}
			/>
		</>
	);
}

function Body({
	state,
	window,
	save,
}: {
	state: State;
	window: UsageWindow;
	save: (filename: string, text: string) => void;
}) {
	if (state.status === "loading") {
		return (
			<section aria-busy="true" aria-label="Loading usage">
				<SkeletonKpiRow />
				<div style={{ marginTop: "1.25rem" }}>
					<SkeletonChart />
				</div>
			</section>
		);
	}
	if (state.status === "error") {
		return (
			<p
				role="alert"
				style={{
					margin: 0,
					padding: "0.625rem 0.875rem",
					background: "var(--color-error-bg)",
					border: "1px solid var(--color-error)",
					borderRadius: "var(--radius-lg)",
				}}
			>
				{state.message} - is the my-usage process still running?
			</p>
		);
	}
	return <Dashboard payload={state.payload} window={window} save={save} />;
}

export function App({
	load,
	save,
}: {
	load: (window: UsageWindow) => Promise<UsagePayload>;
	/** Hands a file to the browser to save (see saveFile.ts); the CSV export's one way out. */
	save: (filename: string, text: string) => void;
}) {
	const [selected, choose] = useWindowParam();
	const [state, setState] = useState<State>({ status: "loading" });
	useScrollToHash(state.status === "ready");
	useEffect(() => {
		// An answer for a window the reader has since left must not replace the current one.
		let current = true;
		setState({ status: "loading" });
		load(selected).then(
			(payload) => {
				if (current) setState({ status: "ready", payload });
			},
			(error: unknown) => {
				if (current) setState({ status: "error", message: errorText(error) });
			},
		);
		return () => {
			current = false;
		};
	}, [load, selected]);
	return (
		<main
			style={{
				maxWidth: 1100,
				margin: "0 auto",
				padding: "1.5rem 1rem 3rem",
				display: "flex",
				flexDirection: "column",
				gap: "1.25rem",
			}}
		>
			<header
				style={{
					display: "flex",
					justifyContent: "space-between",
					alignItems: "flex-start",
					flexWrap: "wrap",
					gap: "0.75rem",
				}}
			>
				<div>
					<h1 style={{ margin: 0, fontSize: "1.25rem", fontWeight: 700 }}>
						my-usage
					</h1>
					<p
						style={{
							margin: "0.25rem 0 0",
							fontSize: "0.8125rem",
							color: "var(--color-text-subtle)",
						}}
					>
						Your opencode usage, read from this machine and priced at published
						rates. Nothing leaves it.
					</p>
				</div>
				<MeasureToggle
					label="Time window"
					value={selected}
					onChange={choose}
					options={WINDOW_OPTIONS}
				/>
			</header>
			<Body state={state} window={selected} save={save} />
		</main>
	);
}
