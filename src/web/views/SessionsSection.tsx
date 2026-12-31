// Sessions for the window: the costliest few, each by when it started, which source and project
// it ran in, the models it used and its responses, tokens and notional cost, as the forked
// dashboard's person page listed its top sessions. A row opens that session in the same kind of
// right-edge drawer as a day (components/Drawer.tsx): its models, each with how many responses it
// made. Only a session's id, times, folder path and token counts are read, never message text.
import {
	type CSSProperties,
	type RefObject,
	useCallback,
	useRef,
	useState,
} from "react";
import type { SessionTotals } from "../../usage-payload";
import { sourceLabel } from "../../usage-source";
import { Card } from "../components/Card";
import { Drawer } from "../components/Drawer";
import { ModelList } from "../components/ModelList";
import { SectionHeader } from "../components/SectionHeader";
import { SortHeader } from "../components/SortHeader";
import { TableScroller } from "../components/TableScroller";
import { formatCurrency, formatInt, formatTokens } from "../lib/formatters";
import { modelKey } from "../lib/modelStacks";
import { projectLabel } from "../lib/projects";
import {
	formatSpan,
	formatStart,
	nextSessionSort,
	SESSION_SORT_PARAM,
	type SessionSortKey,
	sessionButtonNames,
	sessionKey,
	sessionModelRows,
	sortSessions,
} from "../lib/sessions";
import { sameSort } from "../lib/tableSort";
import { useUrlParam } from "../lib/useUrlParam";
import { SECTION_IDS } from "../sections";

const TH: CSSProperties = {
	padding: "0.5rem 0.75rem",
	fontSize: "0.68rem",
	fontWeight: 600,
	letterSpacing: "0.06em",
	textTransform: "uppercase",
	color: "var(--color-text-subtle)",
	borderBottom: "1px solid var(--color-border)",
	textAlign: "right",
};

const TD: CSSProperties = {
	padding: "0.55rem 0.75rem",
	borderBottom: "1px solid var(--color-border)",
	fontFamily: "var(--font-mono)",
	fontSize: "0.8125rem",
	textAlign: "right",
};

const LEFT: CSSProperties = { textAlign: "left" };

const COLUMNS: { key: SessionSortKey; title: string; left?: boolean }[] = [
	{ key: "start", title: "Start", left: true },
	{ key: "source", title: "Source", left: true },
	{ key: "project", title: "Project", left: true },
	{ key: "responses", title: "Responses" },
	{ key: "tokens", title: "Tokens" },
	{ key: "notionalCost", title: "Notional cost" },
];

const NOTE: CSSProperties = {
	margin: "0.25rem 0 0",
	fontSize: "0.75rem",
	color: "var(--color-text-subtle)",
};

const OPEN_BUTTON: CSSProperties = {
	background: "transparent",
	border: 0,
	padding: 0,
	color: "inherit",
	font: "inherit",
	cursor: "pointer",
	textDecoration: "underline dotted",
};

function SessionDetail({
	session,
	labelFor,
	onClose,
	fallbackFocus,
}: {
	session: SessionTotals;
	labelFor: (key: string) => string;
	onClose: () => void;
	/** Where focus lands on close when a click on the row opened it without focusing anything. */
	fallbackFocus: RefObject<HTMLElement | null>;
}) {
	return (
		<Drawer
			ariaLabel={`Session ${session.sessionId}`}
			heading={
				<>
					<span style={{ fontFamily: "var(--font-mono)" }}>
						{formatStart(session.start)}
					</span>
					{" - "}
					{formatCurrency(session.notionalCost)}, {formatTokens(session.tokens)}{" "}
					tokens, {formatInt(session.responses)} responses
				</>
			}
			onClose={onClose}
			fallbackFocus={fallbackFocus}
		>
			{session.responses >= 2 && (
				<p style={{ ...NOTE, margin: "0 0 0.25rem" }}>
					<span style={{ fontFamily: "var(--font-mono)" }}>
						{formatSpan(session.start, session.end)}
					</span>
				</p>
			)}
			<p style={{ ...NOTE, margin: "0 0 0.75rem", overflowWrap: "anywhere" }}>
				{sourceLabel(session.source)} session {session.sessionId} in{" "}
				{session.project}
			</p>
			<ModelList
				models={sessionModelRows(session)}
				labelFor={labelFor}
				showResponses
			/>
		</Drawer>
	);
}

export function SessionsSection({
	sessions,
	sessionCount,
	labelFor,
	windowLabel,
}: {
	/** The window's costliest, as the data route sends them (see aggregateSessions). */
	sessions: SessionTotals[];
	/** How many sessions the window had, of which `sessions` are the costliest. */
	sessionCount: number;
	labelFor: (key: string) => string;
	windowLabel: string;
}) {
	const [selected, setSelected] = useState<string | null>(null);
	// The sort is in the address (myusage-gow.74), not state here: the dashboard is swapped for a
	// loading skeleton at every window or source pick, which unmounts this section. A press is the
	// same place drawn differently, so it rewrites the current history entry.
	const [sort, chooseSort] = useUrlParam(
		SESSION_SORT_PARAM.read,
		SESSION_SORT_PARAM.write,
		sameSort,
	);
	const detail = sessions.find((session) => sessionKey(session) === selected);
	const sortHeader = ({
		key,
		title,
		left,
	}: {
		key: SessionSortKey;
		title: string;
		left?: boolean;
	}) => (
		<SortHeader
			key={key}
			title={title}
			left={left}
			direction={sort?.key === key ? sort.direction : null}
			onSort={() => chooseSort(nextSessionSort(sort, key), "replace")}
		/>
	);
	const buttonNames = sessionButtonNames(sessions);
	const closeDetail = useCallback(() => setSelected(null), []);
	// A click on the row, off its button, focuses nothing, so the table (focusable by script only)
	// is where focus comes back to on close.
	const table = useRef<HTMLTableElement>(null);
	// The payload lists at most the costliest ten: a window with more says so, and that a sort
	// reorders only those.
	const cut = sessionCount > sessions.length;
	return (
		<Card label="Sessions" id={SECTION_IDS.sessions}>
			<SectionHeader title="Sessions" />
			{sessions.length === 0 ? (
				<p style={NOTE}>No usage recorded in this window.</p>
			) : (
				<>
					<p style={NOTE}>
						{windowLabel}:{" "}
						{cut
							? `the ${formatInt(sessions.length)} costliest of ${formatInt(sessionCount)} sessions`
							: `all ${formatInt(sessionCount)} ${sessionCount === 1 ? "session" : "sessions"}`}
						, counting only the responses inside the window.
						{cut
							? ` A sort reorders only the ${formatInt(sessions.length)} listed.`
							: ""}{" "}
						Click a row to see its models. Only a session's id, times, folder
						path and token counts are read, never message text. A model with no
						published price counts as $0 (see Needs pricing).
					</p>
					<TableScroller name="Costliest sessions">
						<table
							aria-label="Costliest sessions"
							ref={table}
							tabIndex={-1}
							style={{
								outline: "none",
								width: "100%",
								borderCollapse: "collapse",
							}}
						>
							<thead>
								<tr>
									{COLUMNS.slice(0, 3).map(sortHeader)}
									<th style={{ ...TH, ...LEFT }}>Models</th>
									{COLUMNS.slice(3).map(sortHeader)}
								</tr>
							</thead>
							<tbody>
								{sortSessions(sessions, sort).map((session) => {
									const key = sessionKey(session);
									return (
										<tr
											key={key}
											onClick={() =>
												setSelected((current) => (current === key ? null : key))
											}
											style={{ cursor: "pointer" }}
										>
											<td style={{ ...TD, ...LEFT }}>
												<button
													type="button"
													aria-haspopup="dialog"
													aria-label={buttonNames.get(key)}
													aria-expanded={key === selected}
													style={OPEN_BUTTON}
												>
													{formatStart(session.start)}
												</button>
											</td>
											<td style={{ ...TD, ...LEFT }}>
												{sourceLabel(session.source)}
											</td>
											<td title={session.project} style={{ ...TD, ...LEFT }}>
												{projectLabel(session.project)}
											</td>
											<td style={{ ...TD, ...LEFT }}>
												{session.models
													.map((model) => labelFor(modelKey(model)))
													.join(", ")}
											</td>
											<td style={TD}>{formatInt(session.responses)}</td>
											<td style={TD}>{formatTokens(session.tokens)}</td>
											<td style={TD}>{formatCurrency(session.notionalCost)}</td>
										</tr>
									);
								})}
							</tbody>
						</table>
					</TableScroller>
				</>
			)}
			{detail && (
				<SessionDetail
					session={detail}
					labelFor={labelFor}
					onClose={closeDetail}
					fallbackFocus={table}
				/>
			)}
		</Card>
	);
}
