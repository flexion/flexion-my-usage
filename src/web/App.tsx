// The page: fetch the usage payload for the chosen time window and usage source (both kept in the
// URL, see useWindowParam and useSourceParam), then lay out the ported sections - KPI row, daily chart, per-model table - in
// the forked dashboard's per-person page order.
import { type CSSProperties, useEffect, useState } from "react";
import {
	periodTotals,
	type SkippedDatabases,
	type UsagePayload,
	unpricedModels,
} from "../usage-payload";
import { sourceLabel } from "../usage-source";
import { type UsageWindow, WINDOW_OPTIONS, windowLabel } from "../usage-window";
import { MeasureToggle, type ToggleOption } from "./components/MeasureToggle";
import { SectionNav } from "./components/SectionNav";
import { SkeletonChart, SkeletonKpiRow } from "./components/Skeleton";
import { csvFilename } from "./lib/csv";
import { modelLabeler, rankModels } from "./lib/modelStacks";
import { useScrollToHash } from "./lib/useScrollToHash";
import { useSourceParam } from "./lib/useSourceParam";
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
	| {
			status: "ready";
			payload: UsagePayload;
			/** The window and source (null: all) this payload answers, not whatever is picked now. */
			window: UsageWindow;
			source: string | null;
	  };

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

/** The source picker's value for all sources: no source is called this, so it can't be mistaken for one. */
const ALL_SOURCES = "all";

/** `All` plus each source present, named as people say them. */
function sourceOptions(sources: string[]): ToggleOption<string>[] {
	return [
		{ value: ALL_SOURCES, label: "All" },
		...sources.map((source) => ({ value: source, label: sourceLabel(source) })),
	];
}

function Dashboard({
	payload,
	window,
	source,
	save,
}: {
	payload: UsagePayload;
	window: UsageWindow;
	/** The source the payload is filtered to, or null for all of them. */
	source: string | null;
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
				sources={payload.sources}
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
				filename={csvFilename(window, days, source)}
				windowLabel={windowLabel(window)}
				save={save}
			/>
		</>
	);
}

/** Visually hidden, still read by assistive tech (the usual clip pattern). */
const VISUALLY_HIDDEN: CSSProperties = {
	position: "absolute",
	width: 1,
	height: 1,
	margin: -1,
	padding: 0,
	overflow: "hidden",
	clip: "rect(0 0 0 0)",
	whiteSpace: "nowrap",
	border: 0,
};

/**
 * What a reader of assistive tech hears when the page reloads under them (a new window or source
 * replaces every section): the one live region on the page, always mounted so a change to its text
 * is announced. Silent while an error shows - the error is its own alert.
 */
export function announcement(state: State): string {
	if (state.status === "loading") return "Loading usage";
	if (state.status === "error") return "";
	const which = state.source
		? `${sourceLabel(state.source)} only`
		: state.payload.sources.length > 1
			? "all sources"
			: "";
	return `Usage loaded: ${[windowLabel(state.window), which].filter(Boolean).join(", ")}`;
}

function Body({
	state,
	window,
	source,
	save,
}: {
	state: State;
	window: UsageWindow;
	source: string | null;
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
	return (
		<Dashboard
			payload={state.payload}
			window={window}
			source={source}
			save={save}
		/>
	);
}

export function App({
	load,
	save,
}: {
	/** The payload for one window and one source (null: all of them). */
	load: (window: UsageWindow, source: string | null) => Promise<UsagePayload>;
	/** Hands a file to the browser to save (see saveFile.ts); the CSV export's one way out. */
	save: (filename: string, text: string) => void;
}) {
	const [selected, choose] = useWindowParam();
	const [requestedSource, chooseSource] = useSourceParam();
	const [state, setState] = useState<State>({ status: "loading" });
	// The sources the last answer listed: the picker stays up while another one loads.
	const [sources, setSources] = useState<string[]>([]);
	// A source in the URL that nothing was read from (an old link, an edit) is all of them: the
	// data route answers it so, and the picker says it.
	const source =
		requestedSource !== null && sources.includes(requestedSource)
			? requestedSource
			: null;
	useScrollToHash(state.status === "ready");
	useEffect(() => {
		// An answer for a window the reader has since left must not replace the current one.
		let current = true;
		setState({ status: "loading" });
		load(selected, requestedSource).then(
			(payload) => {
				if (!current) return;
				setSources(payload.sources);
				setState({
					status: "ready",
					payload,
					window: selected,
					source:
						requestedSource !== null &&
						payload.sources.includes(requestedSource)
							? requestedSource
							: null,
				});
			},
			(error: unknown) => {
				if (current) setState({ status: "error", message: errorText(error) });
			},
		);
		return () => {
			current = false;
		};
	}, [load, selected, requestedSource]);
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
						Your coding-agent usage, read from this machine and priced at
						published rates. Nothing leaves it.
					</p>
				</div>
				<div
					style={{
						display: "flex",
						alignItems: "center",
						flexWrap: "wrap",
						gap: "0.75rem",
					}}
				>
					{sources.length > 1 && (
						<MeasureToggle
							label="Source"
							value={source ?? ALL_SOURCES}
							onChange={(next) =>
								chooseSource(next === ALL_SOURCES ? null : next)
							}
							options={sourceOptions(sources)}
						/>
					)}
					<MeasureToggle
						label="Time window"
						value={selected}
						onChange={choose}
						options={WINDOW_OPTIONS}
					/>
				</div>
			</header>
			<div aria-live="polite" style={VISUALLY_HIDDEN}>
				{announcement(state)}
			</div>
			<Body state={state} window={selected} source={source} save={save} />
		</main>
	);
}
