// The page: fetch the usage payload for the chosen time window and usage source (both kept in the
// URL, see useWindowParam and useSourceParam), then lay out the ported sections - KPI row, daily chart, per-model table - in
// the forked dashboard's per-person page order.
import {
	type CSSProperties,
	type ReactNode,
	useCallback,
	useEffect,
	useRef,
	useState,
} from "react";
import { coverageNote, startsBeforeCoverage } from "../usage-coverage";
import type { DayResponses } from "../usage-day";
import {
	periodTotals,
	type SkippedDatabases,
	type UsagePayload,
	unpricedModels,
} from "../usage-payload";
import { sourceLabel } from "../usage-source";
import { type UsageVersion, versionChanged } from "../usage-version";
import {
	CUSTOM_WINDOW,
	comparesToSameTime,
	type DateRange,
	selectionLabel,
	type UsageWindow,
	WINDOW_OPTIONS,
	type WindowSelection,
} from "../usage-window";
import { UsageRequestError } from "./api";
import { ErrorBoundary } from "./components/ErrorBoundary";
import { MeasureToggle, type ToggleOption } from "./components/MeasureToggle";
import { RangeForm } from "./components/RangeForm";
import { SectionNav } from "./components/SectionNav";
import { SkeletonChart, SkeletonKpiRow } from "./components/Skeleton";
import { csvFilename } from "./lib/csv";
import { localDay } from "./lib/dailyAverage";
import { errorText } from "./lib/errorText";
import { formatInt } from "./lib/formatters";
import { type PollEnv, startPolling } from "./lib/livePolling";
import { unreachableText } from "./lib/liveStatus";
import { modelLabeler, rankModels } from "./lib/modelStacks";
import { PAGE_TITLE, pageTitle } from "./lib/pageTitle";
import { monthProjection } from "./lib/projection";
import { timeZoneNote } from "./lib/timeZoneNote";
import { updatedText } from "./lib/updatedAge";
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
	/** The range in the URL can't be shown, so nothing is loading and nothing is on show. */
	| { status: "idle" }
	| {
			status: "error";
			message: string;
			/** The server answered and said no (a 4xx): it is running, so there is no hint to check. */
			refused: boolean;
	  }
	| {
			status: "ready";
			payload: UsagePayload;
			/** The window and source (null: all) this payload answers, not whatever is picked now. */
			window: WindowSelection;
			source: string | null;
	  };

/** The page's state once `payload` has answered for `window` and the requested source. */
function readyState(
	payload: UsagePayload,
	window: WindowSelection,
	requestedSource: string | null,
): State {
	return {
		status: "ready",
		payload,
		window,
		source:
			requestedSource !== null && payload.sources.includes(requestedSource)
				? requestedSource
				: null,
	};
}

/** The local calendar day of `date` as one number, to tell one day from the next. */
function dayKey(date: Date): number {
	return date.getFullYear() * 10000 + date.getMonth() * 100 + date.getDate();
}

/**
 * Names how many discovered usage files failed to read, or nothing when none did. Count-only on
 * purpose: which usage file failed, and why, already went to the terminal, and a failed file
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
			{`${formatInt(skipped.skipped)} of ${formatInt(skipped.total)} usage ${
				skipped.total === 1 ? "file" : "files"
			} could not be read - see terminal for details.`}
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
	loadDay,
	outliersHidden,
	onToggleOutliers,
	today,
}: {
	payload: UsagePayload;
	window: WindowSelection;
	/** The source the payload is filtered to, or null for all of them. */
	source: string | null;
	save: (filename: string, text: string) => void;
	/** One day's responses for a source (null: all of them). */
	loadDay: LoadDay;
	/** Whether the reader has hidden the Efficiency chart's outlier days (held by App). */
	outliersHidden: boolean;
	onToggleOutliers: () => void;
	/** The local calendar day today, which the Daily Cost average leaves out of a window ending on it. */
	today: string;
}) {
	const {
		days,
		previous,
		previousByModel,
		rates,
		pricedTokens,
		efficiency,
		skills,
		latency,
		projects,
		sessions,
		sessionCount,
		breakdown,
		skipped,
		oldestDays,
	} = payload;
	const labelFor = modelLabeler(days);
	// The day drawer's list is for the source these days were made for, and stays the same function
	// until that changes, so a refresh of the payload does not by itself ask again.
	const loadDayOfSource = useCallback(
		(day: string) => loadDay(day, source),
		[loadDay, source],
	);
	// Each section reads its own figures from the payload inside its own boundary (a function
	// child), so a payload of an unexpected shape, or a bug in one section, costs that section
	// only; the payload is the boundary's reset key, a new object for every answer.
	const guard = (
		title: string,
		id: string,
		draw: () => ReactNode,
	): ReactNode => (
		<ErrorBoundary key={id} title={title} id={id} resetKey={payload}>
			{draw}
		</ErrorBoundary>
	);
	return (
		<>
			<SectionNav />
			<SkipNote skipped={skipped} />
			{guard("Overview", SECTION_IDS.overview, () => (
				<div
					id={SECTION_IDS.overview}
					style={{ scrollMarginTop: SECTION_SCROLL_MARGIN }}
				>
					<UsageKpis
						totals={periodTotals(days)}
						previous={previous}
						previousDays={days.length}
						sameTimeOfDay={comparesToSameTime(window)}
						planMonthlyPrice={payload.planMonthlyPrice}
						windowLabel={selectionLabel(window)}
						projection={monthProjection(window, days)}
						projectionIncomplete={
							window === "mtd" && startsBeforeCoverage(oldestDays, days)
						}
						coverageNote={coverageNote(oldestDays, days)}
					/>
				</div>
			))}
			{guard("Daily Cost", SECTION_IDS.dailyCost, () => (
				<DailyCostSection
					days={days}
					previous={previous}
					sameTimeOfDay={comparesToSameTime(window)}
					today={today}
					labelFor={labelFor}
					windowLabel={selectionLabel(window)}
					sources={payload.sources}
					loadDay={loadDayOfSource}
				/>
			))}
			{guard("Cost distribution by day", SECTION_IDS.distribution, () => (
				<DistributionSection days={days} windowLabel={selectionLabel(window)} />
			))}
			{guard("By Model", SECTION_IDS.byModel, () => (
				<ModelTableSection
					days={days}
					models={rankModels(days)}
					rates={rates}
					pricedTokens={pricedTokens}
					labelFor={labelFor}
					windowLabel={selectionLabel(window)}
					previous={previousByModel}
					previousDays={days.length}
					sameTimeOfDay={comparesToSameTime(window)}
				/>
			))}
			{guard("Needs pricing", SECTION_IDS.needsPricing, () => (
				<UnpricedSection models={unpricedModels(days)} labelFor={labelFor} />
			))}
			{guard("Projects", SECTION_IDS.projects, () => (
				<ProjectsSection
					projects={projects}
					windowLabel={selectionLabel(window)}
				/>
			))}
			{guard("Sessions", SECTION_IDS.sessions, () => (
				<SessionsSection
					sessions={sessions}
					sessionCount={sessionCount}
					labelFor={labelFor}
					windowLabel={selectionLabel(window)}
				/>
			))}
			{guard("Efficiency", SECTION_IDS.efficiency, () => (
				<EfficiencySection
					mix={efficiency}
					days={days}
					toolDays={payload.toolDays}
					windowLabel={selectionLabel(window)}
					outliersHidden={outliersHidden}
					onToggleOutliers={onToggleOutliers}
				/>
			))}
			{guard("Skills", SECTION_IDS.skills, () => (
				<SkillsSection
					skills={skills}
					totalResponses={efficiency.responses}
					windowLabel={selectionLabel(window)}
				/>
			))}
			{guard("Response latency", SECTION_IDS.latency, () => (
				<LatencySection
					latency={latency}
					labelFor={labelFor}
					windowLabel={selectionLabel(window)}
				/>
			))}
			{guard("Export", SECTION_IDS.export, () => (
				<ExportSection
					rows={breakdown}
					projects={projects}
					filename={csvFilename(window, days, source)}
					windowLabel={selectionLabel(window)}
					save={save}
				/>
			))}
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
 * is announced. Silent while an error shows (the error is its own alert) or a bad range is explained.
 */
export function announcement(state: State): string {
	if (state.status === "loading") return "Loading usage";
	if (state.status !== "ready") return "";
	const which = state.source
		? `${sourceLabel(state.source)} only`
		: state.payload.sources.length > 1
			? "all sources"
			: "";
	return `Usage loaded: ${[selectionLabel(state.window), which].filter(Boolean).join(", ")}`;
}

/**
 * The tab's title for what the page shows: the answer's cost, window and source, or the page's name
 * when no answer is on show. An answer whose days cannot be summed (a payload with no usable days,
 * which the page's error boundaries catch and show as an error instead of the answer) is no answer to
 * name, so the title stays the page's.
 */
function titleOf(state: State): string {
	if (state.status !== "ready") return PAGE_TITLE;
	try {
		return pageTitle(
			periodTotals(state.payload.days).notionalCost,
			state.window,
			state.source,
		);
	} catch {
		return PAGE_TITLE;
	}
}

/** Whether two selections are the same window, or the same date range. */
function sameWindow(a: WindowSelection, b: WindowSelection): boolean {
	return typeof a === "string" || typeof b === "string"
		? a === b
		: a.from === b.from && a.to === b.to;
}

function Body({
	state,
	selection,
	source,
	save,
	loadDay,
	outliersHidden,
	onToggleOutliers,
	today,
}: {
	state: State;
	/** The window or range the page is on now, which the ready payload must answer. */
	selection: WindowSelection;
	source: string | null;
	save: (filename: string, text: string) => void;
	loadDay: LoadDay;
	outliersHidden: boolean;
	onToggleOutliers: () => void;
	/** The local calendar day today (see Dashboard). */
	today: string;
}) {
	// An answer for a window or source the reader has just left (Back or Forward moved the URL, and
	// the load for the new one starts only after this render) is not shown: the sections would
	// check what the address holds against days that are not the ones it was made for.
	const stale =
		state.status === "ready" &&
		(!sameWindow(state.window, selection) || state.source !== source);
	if (state.status === "loading" || stale) {
		return (
			<section aria-busy="true" aria-label="Loading usage">
				<SkeletonKpiRow />
				<div style={{ marginTop: "1.25rem" }}>
					<SkeletonChart />
				</div>
			</section>
		);
	}
	if (state.status === "idle") return null;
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
				{state.refused
					? state.message
					: `${state.message} - is the my-usage process still running?`}
			</p>
		);
	}
	// A failure outside any one section (the days every section's labels are read from, the skipped
	// note) is caught here, in place of the sections: the header and the pickers are not inside it.
	return (
		<ErrorBoundary title="Usage" resetKey={state.payload}>
			<Dashboard
				payload={state.payload}
				window={state.window}
				source={source}
				save={save}
				loadDay={loadDay}
				outliersHidden={outliersHidden}
				onToggleOutliers={onToggleOutliers}
				today={today}
			/>
		</ErrorBoundary>
	);
}

/** The page's clock unless a test sets one: asked on every read of the URL, never held. */
const realNow = () => new Date();

/** The picker's value for a custom range: its button, beside the fixed windows. */
const WINDOW_PICKER_OPTIONS: ToggleOption<
	UsageWindow | typeof CUSTOM_WINDOW
>[] = [...WINDOW_OPTIONS, { value: CUSTOM_WINDOW, label: "Custom" }];

const NO_RANGE: DateRange = { from: "", to: "" };

/** The baseline before any payload has loaded; a check never runs while it is still the one held. */
const NO_READING: UsageVersion = { newest: {}, skipped: 0, total: 0 };
/** No failed checks in a row (myusage-gow.87). */
const NO_MISSES = { count: 0, since: 0 };

/** One day's individual responses, for one source (null: all of them). */
type LoadDay = (day: string, source: string | null) => Promise<DayResponses>;

export function App({
	load,
	loadDay,
	save,
	now = realNow,
	live,
}: {
	/** The payload for one window or date range and one source (null: all of them). */
	load: (
		window: WindowSelection,
		source: string | null,
	) => Promise<UsagePayload>;
	/**
	 * One day's individual responses for one source (null: all of them), for the Daily Cost
	 * drawer's list.
	 */
	loadDay: LoadDay;
	/** Hands a file to the browser to save (see saveFile.ts); the CSV export's one way out. */
	save: (filename: string, text: string) => void;
	/** Today, for checking a custom range's end; the real clock unless a test passes one. */
	now?: () => Date;
	/**
	 * Live refresh (myusage-gow.28): the change check and the tab and timer it is scheduled on.
	 * Without it the page loads once and says nothing about freshness.
	 */
	live?: {
		/** The newest usage timestamp per source; the page refetches only when it moves. */
		loadVersion: () => Promise<UsageVersion>;
		env: PollEnv;
	};
}) {
	const [{ selection, problem }, choose] = useWindowParam(now);
	const [requestedSource, chooseSource] = useSourceParam();
	const [state, setState] = useState<State>({ status: "loading" });
	// Whether the Efficiency chart leaves its outlier days' bars out (myusage-gow.47). Held here,
	// not in the section: Body swaps the whole dashboard for a loading skeleton at every window or
	// source the reader picks, which unmounts the section and would reset the choice.
	const [outliersHidden, setOutliersHidden] = useState(false);
	// Custom was pressed with no range applied yet: its fields are open, the data is unchanged.
	const [opening, setOpening] = useState(false);
	const custom = typeof selection !== "string";
	// Whatever moves the selection (a pick, Back, Forward) puts the half-opened fields away: they
	// were opened beside the selection that was there, not this one.
	const selectionKey = custom ? `${selection.from}|${selection.to}` : selection;
	const [seenKey, setSeenKey] = useState(selectionKey);
	if (seenKey !== selectionKey) {
		setSeenKey(selectionKey);
		setOpening(false);
	}
	// The sources the last answer listed: the picker stays up while another one loads.
	const [sources, setSources] = useState<string[]>([]);
	// A source in the URL that nothing was read from (an old link, an edit) is all of them: the
	// data route answers it so, and the picker says it.
	const source =
		requestedSource !== null && sources.includes(requestedSource)
			? requestedSource
			: null;
	useScrollToHash(state.status === "ready");
	// The reading of the snapshot the payload on show was built from: what a check is compared to.
	// Always set by the time a check runs, since checks only run while an answer is on show. The
	// two times beside it are when the page last took in usage and what the clock said at the last
	// check, so the line keeps ageing when a check finds nothing or fails.
	const known = useRef<UsageVersion>(NO_READING);
	// The local calendar day the payload on show was asked for on: the fixed windows end today, so
	// when the day moves on the next check refetches them though no usage landed (myusage-gow.59).
	const loadedDay = useRef(0);
	const [loadedAt, setLoadedAt] = useState(0);
	const [checkedAt, setCheckedAt] = useState(0);
	// The checks that failed in a row since one last worked, and when the first of them ran
	// (myusage-gow.87): two or more and the line under the title says the server can't be reached.
	const [misses, setMisses] = useState(NO_MISSES);
	useEffect(() => {
		// A range that can't be shown is explained beside its fields; there is nothing to ask for.
		if (problem !== null) {
			setState({ status: "idle" });
			return;
		}
		// An answer for a window the reader has since left must not replace the current one.
		let current = true;
		setState({ status: "loading" });
		// The baseline reading comes from the payload on show, never from a check of its own: the
		// payload carries the reading of the snapshot it was built from, so a later check that reads
		// differently refetches, and nothing landing between the two can be missed (myusage-gow.63).
		// The page opens on this one request; the first check is a minute away.
		const day = dayKey(now());
		load(selection, requestedSource).then(
			(payload) => {
				if (!current) return;
				known.current = payload.reading;
				loadedDay.current = day;
				const stamp = now().getTime();
				setLoadedAt(stamp);
				setCheckedAt(stamp);
				setMisses(NO_MISSES);
				setSources(payload.sources);
				setState(readyState(payload, selection, requestedSource));
			},
			(error: unknown) => {
				if (current) {
					setState({
						status: "error",
						message: errorText(error),
						refused:
							error instanceof UsageRequestError &&
							error.status >= 400 &&
							error.status < 500,
					});
				}
			},
		);
		return () => {
			current = false;
		};
	}, [load, selection, problem, requestedSource, now]);
	const ready = state.status === "ready";
	const unreachable = unreachableText(misses.count, misses.since);
	// Under the title, once an answer is on show: which zone its days follow, when the browser's
	// is at another offset (myusage-gow.92).
	const note =
		state.status === "ready"
			? timeZoneNote(
					state.payload.timeZone,
					Intl.DateTimeFormat().resolvedOptions().timeZone,
					now(),
				)
			: undefined;
	// The tab's title says what is on show (myusage-gow.84): the cost, window and source of the
	// answer, so a pinned tab shows the latest answer (live polling pauses while the tab is hidden, so
	// the title catches up once the tab is shown again), and the page's name otherwise.
	const title = titleOf(state);
	useEffect(() => {
		document.title = title;
	}, [title]);
	// Live refresh: while the answer is on show and the tab is visible, look every minute for
	// new usage. Starts over with the selection (the effect's own cleanup retires the old one), so
	// a check always asks for the window and source being shown now, and an answer to one the
	// reader has since left is dropped.
	useEffect(() => {
		if (live === undefined || !ready) return;
		const { env, loadVersion } = live;
		let active = true;
		let checking = false;
		// Whether the check worked, failed, or was dropped (the tab was hidden or the page went while
		// it was in flight: nobody is looking, so it counts for neither).
		const refresh = async (): Promise<"worked" | "failed" | "dropped"> => {
			try {
				const version = await loadVersion();
				if (!active || env.hidden()) return "dropped";
				// A fixed window ends today, so a new day changes it though no usage landed; a custom
				// range has fixed days. A refetch that fails leaves loadedDay alone, so the next
				// check still sees the day change.
				const day = dayKey(now());
				const dayMoved =
					typeof selection === "string" && loadedDay.current !== day;
				// Today is compared with yesterday up to the same clock time, which moves every minute
				// though no usage landed (myusage-gow.83), so it is asked for again at every check.
				if (
					!dayMoved &&
					!comparesToSameTime(selection) &&
					!versionChanged(known.current, version)
				)
					return "worked";
				const payload = await load(selection, requestedSource);
				if (!active) return "dropped";
				known.current = payload.reading;
				loadedDay.current = day;
				const stamp = now().getTime();
				setLoadedAt(stamp);
				setCheckedAt(stamp);
				setSources(payload.sources);
				setState(readyState(payload, selection, requestedSource));
				return "worked";
			} catch {
				// A check or refetch that fails keeps what the page shows and the next minute asks
				// again; it is the count of them in a row that the page speaks up about.
				return env.hidden() ? "dropped" : "failed";
			}
		};
		// One check at a time: a resume right after a tick must not refetch twice.
		const check = () => {
			if (checking) return;
			checking = true;
			void refresh().then((outcome) => {
				checking = false;
				if (!active) return;
				const stamp = now().getTime();
				setCheckedAt(stamp);
				if (outcome === "worked") setMisses(NO_MISSES);
				if (outcome === "failed")
					setMisses((was) => ({
						count: was.count + 1,
						since: was.count === 0 ? stamp : was.since,
					}));
			});
		};
		const stop = startPolling(env, check);
		return () => {
			active = false;
			stop();
		};
	}, [live, load, ready, selection, requestedSource, now]);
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
					{note !== undefined && (
						<p
							style={{
								margin: "0.25rem 0 0",
								fontSize: "0.8125rem",
								color: "var(--color-text-subtle)",
							}}
						>
							{note}
						</p>
					)}
					{live !== undefined && ready && (
						<p
							style={{
								margin: "0.25rem 0 0",
								fontSize: "0.8125rem",
								color: "var(--color-text-subtle)",
							}}
						>
							{/* Only the notice is announced: the age changes every minute and is
							    not live. The region is always mounted, so a screen reader sees it
							    fill. */}
							<span role="status">{unreachable}</span>
							{unreachable === null && updatedText(checkedAt - loadedAt)}
						</p>
					)}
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
						value={custom ? CUSTOM_WINDOW : selection}
						onChange={(next) => {
							if (next === CUSTOM_WINDOW) setOpening(true);
							else {
								setOpening(false);
								choose(next);
							}
						}}
						options={WINDOW_PICKER_OPTIONS}
					/>
				</div>
			</header>
			{(custom || opening) && (
				<RangeForm
					key={custom ? selectionKey : "new"}
					initial={custom ? selection : NO_RANGE}
					problem={problem}
					now={now}
					onApply={(range) => {
						setOpening(false);
						choose(range);
					}}
				/>
			)}
			<div aria-live="polite" style={VISUALLY_HIDDEN}>
				{announcement(state)}
			</div>
			<Body
				state={state}
				selection={selection}
				source={source}
				save={save}
				loadDay={loadDay}
				outliersHidden={outliersHidden}
				onToggleOutliers={() => setOutliersHidden((hidden) => !hidden)}
				today={localDay(now())}
			/>
		</main>
	);
}
