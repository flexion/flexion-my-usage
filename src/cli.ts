// The CLI's whole run, as one covered function (myusage-4xu.7): parse the arguments, preflight
// the Node version, load the frontend build, scan -> price -> aggregate, start the server with the
// build and the aggregated data (myusage-4xu.118: the page is a React app that fetches the data
// from the server, not a document rendered here), open the browser,
// and turn every outcome into an exit code and some text. Every side effect - reading local
// data, fetching prices, listening on a port, spawning a browser, writing to the terminal -
// arrives through `CliDeps`, so cli.test.ts drives this with plain fakes and asserts on what was
// called and what was written. src/index.ts is the only place the real dependencies are wired
// in, and it does nothing else; that split is what keeps index.ts a logic-free composition root
// (see vitest.config.ts's coverage.exclude and scripts/branch-guard.ts).
import {
	aggregateDaily,
	aggregateWindow,
	type RowTable,
	tabulate,
} from "./aggregate.js";
import { parseCliArgs, USAGE } from "./cli-args.js";
import { dayResponsesJson } from "./day-responses.js";
import { NODE_FLOOR, nodeUpgradeMessage } from "./node-version.js";
import { parsePackageVersion } from "./package-version.js";
import type { PricedRow } from "./pricing.js";
import { usableZoneName } from "./process-time-zone.js";
import type { RunningServer, Site, StaticFile } from "./server.js";
import { dedupeRows } from "./sources/dedupe.js";
import type {
	FileStamp,
	NormalizedUsageRow,
	SourceHandle,
	SourceReadOptions,
} from "./sources/types.js";
import { oldestDays } from "./usage-coverage.js";
import { usagePayloadJson } from "./usage-payload.js";
import { sourcesIn } from "./usage-source.js";
import { newestBySource, type UsageVersion } from "./usage-version.js";
import {
	DEFAULT_WINDOW,
	previousPeriodStop,
	type WindowSelection,
	windowDayCount,
	windowSpan,
} from "./usage-window.js";

export interface CliDeps {
	/** `process.versions.node` for real; any "X.Y.Z" string in tests. */
	nodeVersion: string;
	/** The text of the package.json that ships with this program (see src/index.ts). */
	readPackageJson(): Promise<string>;
	discover(): Promise<SourceHandle[]>;
	/**
	 * The size and modification time of a handle's file, which a live-refresh look compares with
	 * the last look's to skip files that have not changed (myusage-gow.62); rejects when it cannot
	 * be taken.
	 */
	stat(handle: SourceHandle): Promise<FileStamp>;
	read(
		handle: SourceHandle,
		options?: SourceReadOptions,
	): Promise<NormalizedUsageRow[]>;
	price(
		rows: NormalizedUsageRow[],
		options: { refresh: boolean; noPriceRefresh: boolean },
	): Promise<PricedRow[]>;
	/**
	 * Prices what a later look at the sources found (the page's change check, myusage-gow.28):
	 * with the table the first `price` used, never touching the network, and saying nothing on
	 * stderr.
	 */
	priceAgain(rows: NormalizedUsageRow[]): Promise<PricedRow[]>;
	/** The frontend build, keyed by URL path (see web-assets.ts); rejects when it's missing. */
	loadAssets(): Promise<ReadonlyMap<string, StaticFile>>;
	/** Starts serving `site` on `port` (0 = any free port) and resolves once it's listening. */
	serve(site: Site, port: number): Promise<RunningServer>;
	openBrowser(url: string): Promise<void>;
	/** The current time; asked per data request, so a long-running server rolls past midnight. */
	now(): Date;
	stdout(text: string): void;
	stderr(text: string): void;
}

/**
 * How many handles are read at once. Reading every handle in one `Promise.all` held every
 * transcript's text in memory together and opened every file at once (a reviewer saw 2.2 GB
 * peak over 60 x 20 MB transcripts, and EMFILE over 3000 files under a 1024 fd limit,
 * myusage-gow.10). A small fixed pool keeps both bounded and still overlaps the I/O.
 */
export const READ_CONCURRENCY = 8;

/** `fn` over `items` with at most `limit` calls in flight; results keep the items' order. */
async function mapBounded<T, R>(
	items: readonly T[],
	limit: number,
	fn: (item: T) => Promise<R>,
): Promise<R[]> {
	const results = new Array<R>(items.length);
	let next = 0;
	const worker = async (): Promise<void> => {
		while (next < items.length) {
			const index = next++;
			results[index] = await fn(items[index] as T);
		}
	};
	await Promise.all(
		Array.from({ length: Math.min(limit, items.length) }, worker),
	);
	return results;
}

/** Exit codes: the conventional 0 / 1 / 2 split (ok / failed / called wrong). */
export const EXIT_OK = 0;
export const EXIT_FAILURE = 1;
export const EXIT_USAGE = 2;

export const PRE_1_3_16_NOTE =
	"Note: usage from before opencode v1.3.16 may be over-billed on reasoning-heavy models " +
	"(OpenAI, Gemini) - an old bug double-counted reasoning tokens, and there's no way to spot " +
	"or correct affected rows after the fact.\n";

export const NO_DATA_HINT =
	"my-usage: no usage data found - looked for opencode under $XDG_DATA_HOME/opencode (or " +
	"~/.local/share/opencode when XDG_DATA_HOME is unset) and for Claude Code under " +
	"$CLAUDE_CONFIG_DIR/projects (or ~/.claude/projects when it is unset) and for Codex CLI " +
	"under $CODEX_HOME/sessions and $CODEX_HOME/archived_sessions (or ~/.codex/sessions and " +
	"~/.codex/archived_sessions when it is unset). If opencode " +
	"keeps its data somewhere else, point OPENCODE_DB at the file.\n";

/**
 * A count with thousands separators ("1,234,567"). Pinned to en-US, like the page's formatInt in
 * src/web/lib/formatters.ts (which this server half can't import), so the line reads the same on
 * every machine whatever the process locale.
 */
function count(n: number): string {
	return n.toLocaleString("en-US");
}

/**
 * More usage files than this on the first look, and a line says they are being read: a full read
 * of a large session folder took over a minute (myusage-gow.62), with nothing else on the
 * terminal. At or below it the run reads as quickly as it ever did, and says nothing extra.
 */
export const LARGE_FIRST_SCAN_FILES = 500;

/** The one line printed for a failure: an Error's own message, or anything else as text. */
export function errorMessage(error: unknown): string {
	return error instanceof Error ? error.message : String(error);
}

/**
 * One `deps.read(handle)` outcome, kept per-handle so a rejection from one database never
 * propagates past its own entry (myusage-4xu.95). Before this, all reads shared one
 * `Promise.all`/`try` with the rest of `runCli`, so a single V2-only channel database (PR #87's
 * own reject-loudly behavior) took the entire run down - no chart at all, even with perfectly
 * good data in the primary database. `ok: true` carries that database's rows; `ok: false` carries
 * the handle and the error so the caller can name exactly which database failed and why. When
 * every result is `ok: false` and at least one was discovered, `runCli` treats that as
 * EXIT_FAILURE (myusage-4xu.97) - distinct from `discover()` finding no handles at all, which
 * stays the soft "nothing to show" case.
 */
type ReadResult =
	| { ok: true; rows: NormalizedUsageRow[] }
	| { ok: false; handle: SourceHandle; error: unknown };

/** One look at the sources: what was discovered, how each read went, and the rows that came back. */
interface Scan {
	handles: SourceHandle[];
	reads: ReadResult[];
	/**
	 * The size and time each handle's file had when this look took them, in the order of
	 * `handles`; none for a handle that is not stamped (opencode's) or whose stat failed.
	 */
	stamps: (FileStamp | undefined)[];
	/** Every database's rows, a response copied into a second transcript counted once. */
	rows: NormalizedUsageRow[];
}

/** A source whose store is read at every look, whatever its size and time say (see `scanner`). */
const ALWAYS_READ_SOURCE = "opencode";

/** What one look kept of a file that read: the size and time it had when the read began, and its rows. */
interface KeptRead {
	stamp: FileStamp;
	result: Extract<ReadResult, { ok: true }>;
}

/** What one handle's look came to: how its read went, and the stamp it was taken with. */
interface Looked {
	result: ReadResult;
	stamp: FileStamp | undefined;
}

/** The size and time `deps.stat` reports, or none when it cannot say. */
async function stampOf(
	deps: CliDeps,
	handle: SourceHandle,
): Promise<FileStamp | undefined> {
	try {
		return await deps.stat(handle);
	} catch {
		// The read that follows will report whatever is wrong with the file, with its own error.
		return undefined;
	}
}

function sameStamp(a: FileStamp, b: FileStamp): boolean {
	return a.size === b.size && a.mtimeMs === b.mtimeMs;
}

/**
 * The one scan, used for the first look at startup and for every look after it (myusage-gow.28),
 * so there is a single path from sources to rows. It discovers the sources and reads each handle,
 * one result per handle (a rejection never leaves its own entry, see ReadResult).
 *
 * A file is read again only when its size or modification time differs from the look before, or
 * when its last read failed (myusage-gow.62): the page polls every minute, and reading every
 * session file each time took over a minute on a machine with 23,000 of them. An unchanged file
 * keeps its rows from the read that found them, and a file no longer discovered loses them. The
 * opencode database is read every look: new rows can sit in its -wal file while the main file's
 * size and time stand still. The stamp is taken before the read, so a file that grows while it is
 * read looks changed at the next look; a file whose read failed keeps no stamp, so it is read
 * again; a file whose stamp cannot be taken is read, and its read reports what is wrong.
 *
 * What is kept is each file's own rows, and the de-duplication runs over all of them at every
 * look: a response copied into a second transcript (resume, fork) is counted once (myusage-gow.9)
 * whichever of the two files is read again, or goes away.
 */
function scanner(
	deps: CliDeps,
): (
	options?: SourceReadOptions,
	discovered?: (handles: readonly SourceHandle[]) => void,
) => Promise<Scan> {
	let kept = new Map<string, KeptRead>();
	return async (readOptions, discovered) => {
		const handles = await deps.discover();
		// After discovery and before the first read: what the caller tells the person is true of
		// the reads about to start.
		discovered?.(handles);
		const next = new Map<string, KeptRead>();
		// Each handle's read is caught right here, not left to reject out of this pool: a promise
		// that always resolves (to an ok/error result) can never abort the run its sibling reads
		// are part of.
		const looked = await mapBounded(
			handles,
			READ_CONCURRENCY,
			async (handle): Promise<Looked> => {
				const key = `${handle.source}\0${handle.path}`;
				const stamp =
					handle.source === ALWAYS_READ_SOURCE
						? undefined
						: await stampOf(deps, handle);
				const before = kept.get(key);
				if (stamp !== undefined && before && sameStamp(before.stamp, stamp)) {
					next.set(key, before);
					return { result: before.result, stamp };
				}
				try {
					const result: ReadResult = {
						ok: true,
						rows: await deps.read(handle, readOptions),
					};
					if (stamp !== undefined) next.set(key, { stamp, result });
					return { result, stamp };
				} catch (error) {
					return { result: { ok: false, handle, error }, stamp };
				}
			},
		);
		kept = next;
		const reads = looked.map((one) => one.result);
		const rows = dedupeRows(
			reads.flatMap((result) => (result.ok ? result.rows : [])),
		);
		return { handles, reads, stamps: looked.map((one) => one.stamp), rows };
	};
}

type ReadFailure = Extract<ReadResult, { ok: false }>;

/** The stderr line for one database that couldn't be read; the wording follows whether anything is left. */
function readFailureLine(failure: ReadFailure, allFailed: boolean): string {
	return (
		`my-usage: couldn't read ${failure.handle.path} (${errorMessage(failure.error)}) - ` +
		(allFailed
			? "skipping it.\n"
			: "skipping it, continuing with what's left.\n")
	);
}

/** The reads that rejected, one per database that couldn't be read. */
function failedReads(scan: Scan): ReadFailure[] {
	return scan.reads.filter((result): result is ReadFailure => !result.ok);
}

/**
 * A genuine failure, not "nothing to show": at least one database was discovered and every
 * single one of them failed to read. Distinct from no database discovered at all (no database
 * configured), which stays EXIT_OK with NO_DATA_HINT. A partial failure - some handles ok, some
 * not - still renders what did come back (myusage-4xu.95).
 */
function everyReadFailed(scan: Scan): boolean {
	return (
		scan.handles.length > 0 && failedReads(scan).length === scan.handles.length
	);
}

/** What the data, day and version routes answer from: the priced rows and what is said about them. */
interface Snapshot {
	priced: PricedRow[];
	/**
	 * The same rows as columns, read once here rather than once per section per request
	 * (myusage-gow.29): a year of heavy usage is some 730,000 rows. Built by the look that found the
	 * rows, so a data request never builds it and every look reflects exactly the rows it scanned.
	 */
	table: RowTable;
	/** Which sources were read, whichever one a request asks for: the page offers them all. */
	sources: string[];
	/**
	 * Names the skip count on the rendered page itself (myusage-4xu.98): the per-database warnings
	 * went to stderr, but once the browser opens, stderr is out of sight. `total` is every
	 * database this scan discovered, the population its failures were counted from.
	 */
	skipped: { skipped: number; total: number };
	/**
	 * How far back each source's usage reaches (myusage-gow.72), from the file times this look
	 * already took and the rows it already read: no file is asked anything more.
	 */
	oldestDays: Record<string, string>;
	/**
	 * What the version route answers for this look, and what every data answer carries
	 * (myusage-gow.63): the page's baseline comes from the payload it shows, so a check that reads
	 * differently refetches and nothing landing between the two can be missed. The skipped counts
	 * are part of the reading: a usage file failing or reading again moves no source's newest time
	 * when another file holds it, yet the page's note on unreadable usage files has to follow
	 * (myusage-8z8).
	 */
	reading: UsageVersion;
}

/**
 * Each source's oldest day (myusage-gow.72). A source read from per-session files goes by the
 * last-modified time of its oldest file, which is what a cleanup of old files deletes by, not by
 * the dates of the responses inside it (a transcript last written on the 14th can hold a response
 * from September). The opencode database is one file written all the time, so it is the day of
 * its earliest response.
 */
function oldestDaysOf(scan: Scan): Record<string, string> {
	return oldestDays([
		...scan.handles.flatMap((handle, i) => {
			const stamp = scan.stamps[i];
			return stamp === undefined
				? []
				: [{ source: handle.source, at: new Date(stamp.mtimeMs) }];
		}),
		...earliestOf(scan.rows, ALWAYS_READ_SOURCE),
	]);
}

/** The earliest response of `source` among `rows` as a time to take the day of; none when it has no row. */
function earliestOf(
	rows: readonly NormalizedUsageRow[],
	source: string,
): { source: string; at: Date }[] {
	let earliest: Date | undefined;
	for (const row of rows) {
		if (
			row.source === source &&
			(earliest === undefined || row.timestamp < earliest)
		) {
			earliest = row.timestamp;
		}
	}
	return earliest === undefined ? [] : [{ source, at: earliest }];
}

function snapshotOf(scan: Scan, priced: PricedRow[]): Snapshot {
	const skipped = {
		skipped: failedReads(scan).length,
		total: scan.handles.length,
	};
	return {
		priced,
		table: tabulate(priced),
		sources: sourcesIn(priced),
		skipped,
		oldestDays: oldestDaysOf(scan),
		reading: { newest: newestBySource(priced), ...skipped },
	};
}

/** A later look's one-line notes (a skipped row, say) go nowhere: the first look already said them. */
const SAY_NOTHING: SourceReadOptions = { warn: () => {} };

/**
 * Runs the CLI end to end and resolves with the process exit code. Never rejects: every failure
 * is written to `deps.stderr` and reported as EXIT_FAILURE (or EXIT_USAGE for a bad command
 * line). On success the server is left running - this process stays alive until a stop signal
 * closes it (see server.ts) - and the browser is opened as a courtesy: if that fails, the URL
 * is already on the terminal, so it's a warning, not a failure.
 *
 * Exit-code contract for discovered-but-unreadable databases (myusage-4xu.97): a database that
 * fails to read is always a per-database warning on stderr, never fatal by itself. It only
 * becomes EXIT_FAILURE for the whole run when EVERY discovered database failed to read - a
 * caller scripting on the exit code (`my-usage || alert`) can then tell "something failed to
 * read" apart from "nothing to show, nothing wrong." Both softer cases still exit EXIT_OK: no
 * database discovered at all (unchanged - see NO_DATA_HINT), and a partial failure where at
 * least one discovered database read successfully (unchanged since myusage-4xu.95 - one bad
 * channel among several good ones shouldn't kill the run).
 */
export async function runCli(
	argv: readonly string[],
	deps: CliDeps,
): Promise<number> {
	const parsed = parseCliArgs(argv);
	if (!parsed.ok) {
		deps.stderr(`${parsed.message}\n`);
		return EXIT_USAGE;
	}
	const { options } = parsed;
	if (options.help) {
		deps.stdout(USAGE);
		return EXIT_OK;
	}
	// After --help (help wins when both are given) and before everything else: the version needs
	// no Node floor, no database, no price table, no server and no browser.
	if (options.version) {
		try {
			deps.stdout(`${parsePackageVersion(await deps.readPackageJson())}\n`);
		} catch (error) {
			deps.stderr(
				`my-usage: couldn't read its own version (${errorMessage(error)})\n`,
			);
			return EXIT_FAILURE;
		}
		return EXIT_OK;
	}

	// Before anything touches the reader: node:sqlite is loaded lazily on the first read (see
	// sources/opencode.ts), so this is early enough to replace Node's own "No such built-in
	// module" with a message that says what to do.
	const upgrade = nodeUpgradeMessage(deps.nodeVersion, NODE_FLOOR);
	if (upgrade !== undefined) {
		deps.stderr(`${upgrade}\n`);
		return EXIT_FAILURE;
	}

	try {
		// First, before any scanning: without the page there is nothing to show the data in, and a
		// missing build (a source checkout that skipped `yarn build`) should fail in milliseconds,
		// not after a full scan and price-table fetch.
		const files = await deps.loadAssets();
		const scanSources = scanner(deps);
		const scan = await scanSources(undefined, (handles) => {
			if (handles.length > LARGE_FIRST_SCAN_FILES) {
				deps.stderr(
					`my-usage: reading ${count(handles.length)} usage files...\n`,
				);
			}
		});
		if (scan.handles.length === 0) deps.stderr(NO_DATA_HINT);
		// Computed before the per-database warnings below so their wording can say the true thing:
		// "continuing with what's left" is only accurate when something actually is left
		// (myusage-4xu.102) - when every database failed, the run is about to exit 1, not continue.
		const allFailed = everyReadFailed(scan);
		for (const result of failedReads(scan)) {
			deps.stderr(readFailureLine(result, allFailed));
		}
		if (allFailed) {
			deps.stderr(
				"my-usage: every discovered usage file failed to read - nothing to show.\n",
			);
			return EXIT_FAILURE;
		}
		const { rows } = scan;
		const priced = await deps.price(rows, {
			refresh: options.refreshPrices,
			noPriceRefresh: options.noPriceRefresh,
		});
		let snapshot = snapshotOf(scan, priced);
		// The zone the days are counted in, read once: the page names it when its own differs.
		const timeZone = usableZoneName(
			Intl.DateTimeFormat().resolvedOptions().timeZone,
		);
		const startedAt = deps.now();
		const days = aggregateDaily(
			snapshot.table,
			windowDayCount(DEFAULT_WINDOW, startedAt),
			startedAt,
		);
		// One scan and one pricing pass serve every window: the data route asks for a window per
		// request (myusage-gow.2), and each answer is the already-priced rows rolled into that
		// window's days. The window is measured from the moment of the request (`deps.now()` is
		// asked every time), so a server left running past midnight doesn't keep showing
		// yesterday's "today". A request reads the clock once and hands that moment to both its
		// window and the previous one, so a request at midnight can't straddle two days.
		// One source's usage, or all of it (myusage-gow.24): the choice is made in the one pass over
		// the rows, so every section follows it - including the previous window the tiles compare
		// against. A source that wasn't read is all of them.
		const data = (window: WindowSelection, source: string | null) => {
			// A custom range (myusage-gow.27) ends on its last day, whatever today is; the server has
			// already checked it, and the one before it is the same number of days back from there.
			// The clock is read once: the window, its end and the previous period's cut all follow it.
			const requestedAt = deps.now();
			const { dayCount, end: now } = windowSpan(window, requestedAt);
			// One look's snapshot, taken once: a look finishing while this answers is the next request's.
			const { table, sources, skipped, oldestDays, reading } = snapshot;
			return usagePayloadJson({
				// Every section, and the window just before it for the tiles' change badges
				// (myusage-gow.3), from one pass over the rows (myusage-gow.29).
				...aggregateWindow(
					table,
					dayCount,
					now,
					source,
					previousPeriodStop(window, requestedAt),
				),
				sources,
				planMonthlyPrice: options.plan,
				skipped,
				oldestDays,
				timeZone,
				reading,
			});
		};

		// One local day's responses (myusage-gow.32), from the same look's rows as `data`: the page
		// asks for them when a day is opened, and a look finishing in between is the next request's.
		const day = (date: string, source: string | null) =>
			dayResponsesJson(snapshot.table, date, source);

		// Live refresh (myusage-gow.28): nothing is watched and nothing runs on a timer here. The
		// page polls the version route; each poll looks at the sources again (every poll in flight
		// at once shares the one scan), reading only the files that changed since the last look
		// (myusage-gow.62), and answers with what that found, and by then `data` already
		// holds the same rows, so a page that sees the version move and refetches gets them. The page
		// takes its baseline from the reading every data answer carries, so it opens without asking
		// for a version (myusage-gow.63). A look
		// that fails - every source unreadable, or discovery itself failing - leaves the last good
		// snapshot in place. A look where only some databases fail keeps what the others returned.
		// Either way each distinct reason is told on stderr once, never repeated every minute and
		// never fatal to the server; a reason that clears and comes back is told again. A look never
		// goes to the network: it prices with the table the first look used (deps.priceAgain).
		let rescanning: Promise<void> | undefined;
		let lastFailure: string | undefined;
		// The per-database reasons already told, so a database that stays locked is said once.
		let toldReads = new Set<string>(
			failedReads(scan).map((f) => readFailureLine(f, false)),
		);
		const rescan = async (): Promise<void> => {
			try {
				const again = await scanSources(SAY_NOTHING);
				const lines = failedReads(again).map((f) => readFailureLine(f, false));
				const allFailedAgain = everyReadFailed(again);
				// What the failed databases said before is not said again, and one that read in
				// between is forgotten, so it is told if it fails again. When every database failed
				// the thrown reason below carries their messages but not their paths, so that look
				// tells nothing per database and leaves the told set alone: a database still failing
				// once the others read again is named then, unless it was named before.
				if (!allFailedAgain) {
					for (const line of lines) if (!toldReads.has(line)) deps.stderr(line);
					toldReads = new Set(lines);
				}
				if (allFailedAgain) {
					const reasons = failedReads(again).map((f) => errorMessage(f.error));
					throw new Error(
						`every discovered usage file failed to read: ${reasons.join("; ")}`,
					);
				}
				snapshot = snapshotOf(again, await deps.priceAgain(again.rows));
				lastFailure = undefined;
			} catch (error) {
				const message = errorMessage(error);
				if (message !== lastFailure) {
					deps.stderr(
						`my-usage: couldn't look at your usage again (${message}) - still showing what was read before.\n`,
					);
				}
				lastFailure = message;
			}
		};
		const version = async (): Promise<string> => {
			rescanning ??= rescan().finally(() => {
				rescanning = undefined;
			});
			await rescanning;
			return JSON.stringify(snapshot.reading);
		};

		const server = await deps.serve(
			{ files, data, day, version, now: deps.now },
			options.port,
		);
		// Report what the page shows (the window's responses), and separately how many rows were
		// scanned: aggregateDaily always returns one bucket per window day and drops rows outside
		// it, so `rows.length` alone would overcount and `days.length` alone is just the window.
		const inWindow = days.reduce((n, day) => n + day.responses, 0);
		// The note is about opencode rows this run cannot tell apart (old ones look like new), so the
		// honest condition is one opencode response read; no attempt is made to spot old rows.
		const note = rows.some((r) => r.source === "opencode")
			? PRE_1_3_16_NOTE
			: "";
		deps.stdout(
			`my-usage: ${count(inWindow)} ${inWindow === 1 ? "response" : "responses"} ` +
				`in the last ${days.length} days (${count(rows.length)} scanned in total)\n${note}`,
		);
		deps.stdout(`Serving at ${server.url} - press Ctrl+C to stop.\n`);

		if (options.open) {
			try {
				await deps.openBrowser(server.url);
			} catch (error) {
				deps.stderr(
					`my-usage: couldn't open a browser (${errorMessage(error)}) - open ${server.url} yourself.\n`,
				);
			}
		}
		return EXIT_OK;
	} catch (error) {
		deps.stderr(`my-usage: ${errorMessage(error)}\n`);
		return EXIT_FAILURE;
	}
}
