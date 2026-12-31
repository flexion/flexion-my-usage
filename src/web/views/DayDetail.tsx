// One day's detail, opened by clicking a bar (or picking the day in the date input), as a drawer
// fixed to the right edge (components/Drawer.tsx): the day's per-model totals from the payload,
// which are there at once, and under them the day's individual responses, newest first, asked of
// the server when the day opens (see usage-day.ts). Another bar swaps the day and the open one's
// bar toggles it shut. Opening it closes an open session drawer (one drawer at a time).
import { type CSSProperties, type RefObject, useEffect, useState } from "react";
import type { DayResponse, DayResponses } from "../../usage-day";
import type { DayBucket } from "../../usage-payload";
import { sourceLabel } from "../../usage-source";
import { Drawer } from "../components/Drawer";
import { ModelList } from "../components/ModelList";
import {
	formatCurrency,
	formatDuration,
	formatInt,
	formatTokens,
} from "../lib/formatters";
import { modelKey, rankModels } from "../lib/modelStacks";

const NOTE: CSSProperties = {
	margin: "0.25rem 0 0",
	color: "var(--color-text-subtle)",
};

const TH: CSSProperties = {
	padding: "0.3rem 0.4rem",
	fontSize: "0.65rem",
	fontWeight: 600,
	color: "var(--color-text-subtle)",
	borderBottom: "1px solid var(--color-border)",
	textAlign: "right",
	whiteSpace: "nowrap",
};

const TD: CSSProperties = {
	padding: "0.25rem 0.4rem",
	borderBottom: "1px solid var(--color-border)",
	fontFamily: "var(--font-mono)",
	fontSize: "0.72rem",
	textAlign: "right",
	whiteSpace: "nowrap",
};

/** The reason that a response was cut off (and paid for, incomplete): marked by weight and colour. */
const CUT_OFF = "max_tokens";

const LEFT: CSSProperties = { textAlign: "left" };

/** The time of day, local, to the second: 14:03:09. The day is the drawer's own heading. */
function clock(iso: string): string {
	const at = new Date(iso);
	const pad = (n: number) => String(n).padStart(2, "0");
	return `${pad(at.getHours())}:${pad(at.getMinutes())}:${pad(at.getSeconds())}`;
}

/** What the day's answer said, or that it is still on its way or could not be had. */
type Listing = { day: string; answer: DayResponses | "failed" };

function StopReason({ reason }: { reason: string | null }) {
	if (reason === null) return "-";
	if (reason !== CUT_OFF) return reason;
	return (
		<span style={{ fontWeight: 700, color: "var(--color-warning)" }}>
			{reason} (cut off)
		</span>
	);
}

function ResponseRow({
	response,
	labelFor,
}: {
	response: DayResponse;
	labelFor: (key: string) => string;
}) {
	return (
		<tr>
			<td style={{ ...TD, ...LEFT }}>{clock(response.time)}</td>
			<td style={{ ...TD, ...LEFT }}>{sourceLabel(response.source)}</td>
			<td style={{ ...TD, ...LEFT }}>{labelFor(modelKey(response))}</td>
			<td style={TD}>{formatTokens(response.input)}</td>
			<td style={TD}>{formatTokens(response.cacheRead)}</td>
			<td style={TD}>{formatTokens(response.cacheWrite)}</td>
			<td style={TD}>{formatTokens(response.output + response.reasoning)}</td>
			<td style={TD}>
				{response.cost === null ? "no rate" : formatCurrency(response.cost)}
			</td>
			<td style={TD}>
				{response.tools === null ? "-" : formatInt(response.tools)}
			</td>
			<td style={{ ...TD, ...LEFT }}>
				<StopReason reason={response.stopReason} />
			</td>
			<td style={TD}>
				{response.responseMs === null
					? "-"
					: formatDuration(response.responseMs)}
			</td>
		</tr>
	);
}

function ResponseList({
	answer,
	labelFor,
}: {
	answer: DayResponses;
	labelFor: (key: string) => string;
}) {
	const { responses, total } = answer;
	if (responses.length === 0) {
		return <p style={NOTE}>No responses on this day.</p>;
	}
	return (
		<>
			{total > responses.length && (
				<p style={NOTE}>
					Showing the newest {formatInt(responses.length)} of {formatInt(total)}{" "}
					responses
				</p>
			)}
			{/* A scroller a keyboard can reach: without a tab stop, the columns past the drawer's edge
			    could only be scrolled to with a pointer. */}
			<section
				// biome-ignore lint/a11y/noNoninteractiveTabindex: a scrollable region must be focusable
				tabIndex={0}
				aria-label={`Responses on ${answer.day}, scrollable`}
				style={{ overflowX: "auto", marginTop: "0.5rem" }}
			>
				<table
					aria-label={`Responses on ${answer.day}`}
					style={{ width: "100%", borderCollapse: "collapse" }}
				>
					<thead>
						<tr>
							<th style={{ ...TH, ...LEFT }}>Time</th>
							<th style={{ ...TH, ...LEFT }}>Source</th>
							<th style={{ ...TH, ...LEFT }}>Model</th>
							<th style={TH}>Input</th>
							<th style={TH}>Cache read</th>
							<th style={TH}>Cache write</th>
							<th style={TH} title="Output tokens, reasoning included">
								Output
							</th>
							<th style={TH}>Cost</th>
							<th style={TH}>Tools</th>
							<th style={{ ...TH, ...LEFT }}>Stop</th>
							<th style={TH}>Response time</th>
						</tr>
					</thead>
					<tbody>
						{responses.map((response, index) => (
							<ResponseRow
								// Nothing names a response on the wire, and two can share a second: the
								// list is only ever replaced whole, so its order is its identity.
								// biome-ignore lint/suspicious/noArrayIndexKey: see above
								key={index}
								response={response}
								labelFor={labelFor}
							/>
						))}
					</tbody>
				</table>
			</section>
		</>
	);
}

/** A step button for the drawer: aria-disabled at the window's end, so a press there keeps focus. */
function StepButton({
	label,
	to,
	onStep,
}: {
	label: string;
	/** The day it opens, or null at the window's end. */
	to: string | null;
	onStep: (day: string) => void;
}) {
	return (
		<button
			type="button"
			aria-disabled={to === null}
			onClick={() => {
				if (to !== null) onStep(to);
			}}
			style={{
				background: "transparent",
				border: "1px solid var(--color-border)",
				borderRadius: "var(--radius-sm)",
				color:
					to === null ? "var(--color-text-subtle)" : "var(--color-text-muted)",
				fontSize: "0.72rem",
				padding: "0.2rem 0.5rem",
				cursor: to === null ? "default" : "pointer",
				whiteSpace: "nowrap",
			}}
		>
			{label}
		</button>
	);
}

export function DayDetail({
	day,
	labelFor,
	loadResponses,
	previousDay,
	nextDay,
	onStep,
	onClose,
	fallbackFocus,
	keepFocusOnFallback,
}: {
	day: DayBucket;
	labelFor: (key: string) => string;
	/**
	 * The day's individual responses (the day route, for the source on show). Keep it the same
	 * function from one render to the next: a new one asks again.
	 */
	loadResponses: (day: string) => Promise<DayResponses>;
	/** The day before and the day after this one in the window, or null at its first and last day. */
	previousDay: string | null;
	nextDay: string | null;
	/** Open another day of the window. */
	onStep: (day: string) => void;
	onClose: () => void;
	/** Where focus lands on close when nothing focusable opened the drawer (see Drawer). */
	fallbackFocus?: RefObject<HTMLElement | null>;
	/** Leave focus on the fallback when it opened the drawer (see Drawer). */
	keepFocusOnFallback?: boolean;
}) {
	const models = rankModels([day]);
	// Asked when a day opens, and again when the totals above move under it (a live refresh found
	// responses on it). An answer is kept with the day it was for: one that arrives after another
	// day was opened is dropped on arrival, and a render that finds the last answer is for another
	// day shows none, so a day never wears the rows of the one before it.
	const [listing, setListing] = useState<Listing | null>(null);
	const asked = day.day;
	// The heading's own figures (cost, tokens, responses) are what move on a refresh, so the list asks
	// again when any of them does.
	const {
		responses: dayResponses,
		tokens: dayTokens,
		notionalCost: dayCost,
	} = day;
	useEffect(() => {
		// The totals are read here only to ask again when they move.
		void dayResponses;
		void dayTokens;
		void dayCost;
		let current = true;
		loadResponses(asked).then(
			(answer) => {
				if (current) setListing({ day: asked, answer });
			},
			() => {
				if (current) setListing({ day: asked, answer: "failed" });
			},
		);
		return () => {
			current = false;
		};
	}, [asked, loadResponses, dayResponses, dayTokens, dayCost]);
	const answer = listing?.day === asked ? listing.answer : null;
	return (
		<Drawer
			ariaLabel={`Usage on ${day.day}`}
			heading={
				<>
					<span style={{ fontFamily: "var(--font-mono)" }}>{day.day}</span>
					{" - "}
					{formatCurrency(day.notionalCost)}, {formatTokens(day.tokens)} tokens,{" "}
					{formatInt(day.responses)} responses
				</>
			}
			actions={
				<>
					<StepButton label="Previous day" to={previousDay} onStep={onStep} />
					<StepButton label="Next day" to={nextDay} onStep={onStep} />
				</>
			}
			onClose={onClose}
			fallbackFocus={fallbackFocus}
			keepFocusOnFallback={keepFocusOnFallback}
		>
			{models.length === 0 ? (
				<p style={{ margin: 0, color: "var(--color-text-subtle)" }}>
					No usage on this day.
				</p>
			) : (
				<ModelList models={models} labelFor={labelFor} />
			)}
			<h4 style={{ margin: "1rem 0 0", fontSize: "0.8125rem" }}>Responses</h4>
			{answer === null ? (
				<p role="status" style={NOTE}>
					Loading this day's responses...
				</p>
			) : answer === "failed" ? (
				<p role="alert" style={NOTE}>
					Couldn't load this day's responses. The totals above are unaffected.
				</p>
			) : (
				<ResponseList answer={answer} labelFor={labelFor} />
			)}
		</Drawer>
	);
}
