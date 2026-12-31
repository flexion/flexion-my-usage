// Per-model ranking for the window, ported from the forked dashboard's By Model view. The
// reader picks the measure the models are ranked by (cost, tokens or responses); each row shows
// its share of that measure's window total as a bar and a percentage, and two KPIs above the
// table give the window's responses and tokens. The dashboard's cost-composition
// bar is here too (myusage-gow.52), a thin stacked bar under each row's notional cost: the share
// of that cost from input, cache read, cache write, output and reasoning tokens, named by a
// legend above the table. The dashboard shared the cost out by Anthropic's fixed rate ratios,
// which is wrong for other vendors' models; this one multiplies each bucket's tokens over the
// model's priced responses (the data route's `pricedTokens`) by that model's own rates (lib/
// costMix). The bar is a drawing with a text alternative, not a keyboard stop, and a model with
// no cost has none. The same "not real spend" badge treatment that dashboard gave subscription
// rows is reused for models no published rate covered. The last column, "vs previous" (myusage-gow.40), is each model's change
// in the measure the table is ranked by against the window of the same length just before it (the
// data route sends that window's cost, tokens and responses per model): up, down, flat or new by
// the KPI tiles' own rules, with rising cost the thing flagged, shown as an arrow and words and
// never as colour alone. A family compares its versions summed in both windows, those the window
// no longer lists included. Models are grouped into families (see modelFamily): a family with
// several versions is one collapsed row with summed figures and a toggle that reveals its versions; a family of one model is just that
// model's plain row. Which families are open is local state keyed by family name, so it survives
// a re-rank. The chosen measure is kept in the address (`rank`), so it survives a re-rank, a
// window or source pick and a reload.
//
// Each model row, each family row and each version row also has a button that opens that model (or
// the family, its versions summed) in the right-edge drawer the day and session details use
// (ModelDetail). Which one is open is local state keyed by the model's key or the family's name, so
// a re-rank does not close it, and a window that no longer holds it does.
import {
	type CSSProperties,
	type MouseEvent,
	type ReactNode,
	useId,
	useRef,
	useState,
} from "react";
import type {
	DayBucket,
	PreviousModelTotals,
	PricedTokens,
	RateCard,
} from "../../usage-payload";
import { Card } from "../components/Card";
import { KpiCard } from "../components/KpiCard";
import { MeasureToggle, type ToggleOption } from "../components/MeasureToggle";
import {
	ListPriceBadge,
	NoRateBadge,
	OverrideBadge,
} from "../components/RateBadges";
import { SectionHeader } from "../components/SectionHeader";
import { TrendBadge } from "../components/TrendBadge";
import { COST_PARTS, type CostMix, costMixOf } from "../lib/costMix";
import { formatCurrency, formatInt, formatTokens } from "../lib/formatters";
import {
	changeOf,
	previousOfFamily,
	previousOfModel,
} from "../lib/modelChange";
import {
	groupModelFamilies,
	type ModelFamily,
	spokenFamilyName,
} from "../lib/modelFamily";
import {
	measureTotal,
	measureValue,
	type RankFigures,
	type RankMeasure,
	rankBy,
	shareOf,
	sharePct,
} from "../lib/modelRanking";
import type { ModelRow } from "../lib/modelStacks";
import { previousLabel } from "../lib/trend";
import { rankFromSearch, rankSearch } from "../lib/urlChoice";
import { useUrlParam } from "../lib/useUrlParam";
import { SECTION_IDS } from "../sections";
import { ModelDetail } from "./ModelDetail";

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

const RANK_OPTIONS: ToggleOption<RankMeasure>[] = [
	{ value: "cost", label: "Cost" },
	{ value: "tokens", label: "Tokens" },
	{ value: "responses", label: "Responses" },
];

/** The share bar's fill, in percent to a tenth, so the bar and its figure round alike. */
function barPercent(share: number): number {
	return Number((share * 100).toFixed(1));
}

function ShareBar({ share, name }: { share: number; name: string }) {
	return (
		<meter
			className="share-bar"
			aria-label={name}
			min={0}
			max={100}
			value={barPercent(share)}
		/>
	);
}

/**
 * A row's cost mix: a thin stacked bar of the parts that cost something, each as wide as its
 * share, in the legend's colours. A drawing, so one image with the parts' percents as its text
 * alternative and nothing in it to focus.
 */
function CostBar({ mix }: { mix: CostMix }) {
	return (
		<div
			role="img"
			aria-label={mix.summary}
			style={{
				display: "flex",
				width: 80,
				height: 6,
				marginTop: 4,
				marginLeft: "auto",
				borderRadius: 3,
				overflow: "hidden",
				background: "var(--color-surface-2)",
			}}
		>
			{mix.parts.map((part) => (
				<span
					key={part.key}
					data-part={part.key}
					data-swatch={part.color}
					style={{
						width: `${part.percent}%`,
						background: part.color,
					}}
				/>
			))}
		</div>
	);
}

/** Names the five colours the cost bars are drawn in. */
function CostLegend() {
	const id = useId();
	return (
		<div
			style={{
				display: "flex",
				alignItems: "center",
				flexWrap: "wrap",
				gap: "0.25rem 1rem",
				padding: "0 1.5rem 0.75rem",
				fontSize: "0.75rem",
				color: "var(--color-text-muted)",
			}}
		>
			<span id={id} style={{ color: "var(--color-text-subtle)" }}>
				Cost by token type
			</span>
			<ul
				aria-labelledby={id}
				style={{
					display: "flex",
					flexWrap: "wrap",
					gap: "0.25rem 1rem",
					margin: 0,
					padding: 0,
					listStyle: "none",
				}}
			>
				{COST_PARTS.map((part) => (
					<li
						key={part.key}
						style={{ display: "inline-flex", alignItems: "center", gap: 6 }}
					>
						<span
							aria-hidden="true"
							data-swatch={part.color}
							style={{
								width: 10,
								height: 10,
								borderRadius: 2,
								background: part.color,
							}}
						/>
						{part.label}
					</li>
				))}
			</ul>
		</div>
	);
}

interface DetailsProps {
	open: boolean;
	onOpen: (event: MouseEvent<HTMLButtonElement>) => void;
}

/** Opens a model's drawer. Named by the row's label, with no text of its own to read twice. */
function DetailsButton({
	name,
	open,
	onOpen,
}: { name: string } & DetailsProps) {
	return (
		<button
			type="button"
			aria-label={`${name}, show model details`}
			aria-haspopup="dialog"
			aria-expanded={open}
			onClick={onOpen}
			style={{
				flexShrink: 0,
				marginLeft: 8,
				padding: "2px 4px",
				border: "1px solid var(--color-border)",
				borderRadius: "var(--radius-sm)",
				background: open ? "var(--color-surface-2)" : "none",
				color: "var(--color-text-muted)",
				cursor: "pointer",
				lineHeight: 0,
			}}
		>
			<svg
				aria-hidden="true"
				focusable="false"
				width="12"
				height="12"
				viewBox="0 0 12 12"
				fill="currentColor"
			>
				<rect x="1" y="6" width="2.5" height="5" />
				<rect x="4.75" y="2" width="2.5" height="9" />
				<rect x="8.5" y="4" width="2.5" height="7" />
			</svg>
		</button>
	);
}

/**
 * What an open id names: a family's name, which opens its versions summed, or one model's key.
 * Null when the window no longer holds it.
 */
function opened(
	families: ModelFamily[],
	id: string,
	labelFor: (key: string) => string,
): { title: string; spokenTitle: string; rows: ModelRow[] } | null {
	for (const family of families) {
		if (family.name === id)
			return {
				title: family.name,
				spokenTitle: spokenFamilyName(family, labelFor),
				rows: family.models,
			};
		const row = family.models.find((model) => model.key === id);
		if (row) {
			const title = labelFor(row.key);
			return { title, spokenTitle: title, rows: [row] };
		}
	}
	return null;
}

/**
 * One table row. `label` is the first cell's content and `name` its plain-text name (for the
 * details button's and the bar's accessible labels; a family's carries "family" where a version
 * reads the same); `indent` nests a version under its family.
 */
function FigureRow({
	label,
	name,
	figures,
	measure,
	total,
	details,
	before,
	comparedTo,
	mix,
	indent = false,
}: {
	label: ReactNode;
	name: string;
	figures: RankFigures &
		Pick<ModelRow, "unpricedTokens" | "overridden" | "listPriced">;
	measure: RankMeasure;
	/** The window's total of `measure`, which every row's share divides by. */
	total: number;
	/** The button that opens this row's model drawer. */
	details: DetailsProps;
	/** What this row made in the previous window, in the same figures. */
	before: RankFigures;
	/** The previous window's name, e.g. "previous 30 days", for the change's spoken label. */
	comparedTo: string;
	/** Where this row's cost went, or null for a row with no cost. */
	mix: CostMix | null;
	indent?: boolean;
}) {
	const value = measureValue(figures, measure);
	const change = changeOf(figures, before, measure);
	return (
		<tr>
			<td
				style={{
					...TD,
					textAlign: "left",
					paddingLeft: indent ? "2.75rem" : "1.5rem",
					maxWidth: 320,
					whiteSpace: "nowrap",
				}}
			>
				{/* Only the label and its marks clip: the details button stays in view.
				    The 4px padding (cancelled by the margin) keeps the clip box clear of
				    the family toggle's focus ring (2px outline + 2px offset). */}
				<div style={{ display: "flex", alignItems: "center" }}>
					<span
						style={{
							minWidth: 0,
							padding: 4,
							margin: -4,
							overflow: "hidden",
							textOverflow: "ellipsis",
						}}
					>
						{label}
						{figures.unpricedTokens > 0 && (
							<NoRateBadge tokens={figures.unpricedTokens} />
						)}
						{figures.overridden && <OverrideBadge />}
						{figures.listPriced && <ListPriceBadge />}
					</span>
					<DetailsButton name={name} {...details} />
				</div>
			</td>
			<td style={{ ...TD, color: "var(--color-text-muted)" }}>
				{formatInt(figures.responses)}
			</td>
			<td style={{ ...TD, color: "var(--color-text-muted)" }}>
				{formatTokens(figures.tokens)}
			</td>
			<td
				style={{
					...TD,
					color: "var(--color-accent-text)",
					fontWeight: 600,
				}}
			>
				{formatCurrency(figures.notionalCost)}
				{mix && <CostBar mix={mix} />}
			</td>
			<td style={TD}>
				<div
					style={{
						display: "flex",
						alignItems: "center",
						justifyContent: "flex-end",
						gap: "0.5rem",
						color: "var(--color-text-muted)",
					}}
				>
					<ShareBar
						share={shareOf(value, total)}
						name={`${name} share of ${measure}`}
					/>
					<span style={{ minWidth: "3.5rem" }}>{sharePct(value, total)}</span>
				</div>
			</td>
			<td style={{ ...TD, paddingRight: "1.5rem", whiteSpace: "nowrap" }}>
				{change.direction === "none" ? (
					"-"
				) : (
					<TrendBadge trend={change} comparedTo={comparedTo} compact />
				)}
			</td>
		</tr>
	);
}

function FamilyToggle({
	name,
	open,
	onToggle,
}: {
	name: string;
	open: boolean;
	onToggle: () => void;
}) {
	return (
		<button
			type="button"
			aria-expanded={open}
			onClick={onToggle}
			style={{
				display: "inline-flex",
				alignItems: "center",
				gap: 8,
				padding: 0,
				border: 0,
				background: "none",
				color: "inherit",
				font: "inherit",
				cursor: "pointer",
			}}
		>
			<span
				aria-hidden="true"
				style={{
					width: 0,
					height: 0,
					borderTop: "4px solid transparent",
					borderBottom: "4px solid transparent",
					borderLeft: "5px solid currentColor",
					transform: open ? "rotate(90deg)" : "none",
				}}
			/>
			{name}
		</button>
	);
}

/** A numeric column header; the one the table is ranked by says so to assistive tech. */
function MeasureHeader({
	children,
	column,
	measure,
	last = false,
}: {
	children: ReactNode;
	column: RankMeasure | null;
	measure: RankMeasure;
	last?: boolean;
}) {
	return (
		<th
			aria-sort={column === measure ? "descending" : undefined}
			style={last ? { ...TH, paddingRight: "1.5rem" } : TH}
		>
			{children}
		</th>
	);
}

export function ModelTableSection({
	days,
	models,
	rates,
	pricedTokens,
	labelFor,
	windowLabel,
	previous,
	previousDays,
	sameTimeOfDay,
}: {
	/** Every day of the window: the model drawer draws its series from them. */
	days: DayBucket[];
	/** The rates each model was priced with (the data route's rate cards): the drawer shows them. */
	rates: RateCard[];
	/** Each model's tokens over its priced responses (the data route's): the cost bars and the drawer's list multiply them by `rates`. */
	pricedTokens: PricedTokens[];
	/** Every model with usage in the window, in any order: the section ranks them itself. */
	models: ModelRow[];
	labelFor: (key: string) => string;
	windowLabel: string;
	/** What each model made in the window of the same length just before: the change column's base. */
	previous: PreviousModelTotals[];
	/** How many days that window (and this one) cover, for the change's spoken label. */
	previousDays: number;
	/** True for Today: the change is against yesterday up to the same clock time. */
	sameTimeOfDay: boolean;
}) {
	// The rank is in the address (myusage-gow.73), not state here: the dashboard is swapped for a
	// loading skeleton at every window or source pick, which unmounts this section. A toggle is
	// the same place drawn differently, so it rewrites the current history entry.
	const [measure, chooseMeasure] = useUrlParam(rankFromSearch, rankSearch);
	const setMeasure = (next: RankMeasure) => chooseMeasure(next, "replace");
	const [openFamilies, setOpenFamilies] = useState<Record<string, boolean>>({});
	const [open, setOpen] = useState<string | null>(null);
	// The row button that opened the drawer, which the drawer returns focus to when it closes.
	const opener = useRef<HTMLElement | null>(null);
	const total = measureTotal(models, measure);
	const families = groupModelFamilies(rankBy(models, measure), measure);
	const detail = open === null ? null : opened(families, open, labelFor);
	// A model the window no longer holds (another window was picked) has no drawer to keep.
	if (open !== null && detail === null) setOpen(null);
	const detailsFor = (id: string): DetailsProps => ({
		open: open === id,
		onOpen: (event) => {
			// Focus the button itself: a click does not in Safari. The drawer returns focus to
			// whatever was focused when it opened, so without this Escape would have nowhere to
			// go, and a swap from one model to another would let the drawer being replaced hand
			// focus back to its own opener, which the new drawer would then take for its opener.
			event.currentTarget.focus({ preventScroll: true });
			opener.current = event.currentTarget;
			setOpen(open === id ? null : id);
		},
	});
	// A match pressed in the drawer swaps it for another model's. As with a row, focus goes back to
	// the opener before the swap, so the drawer being replaced does not hand it there on its way
	// out with a scroll that would jump the page to a row that may be off screen. The model already
	// open has no swap, and focus stays in the drawer.
	const switchTo = (id: string) => {
		if (id !== open && opener.current?.isConnected)
			opener.current.focus({ preventScroll: true });
		setOpen(id);
	};
	const mixOf = (rows: ModelRow[]) => costMixOf(rows, pricedTokens, rates);
	// The last column's heading says what the change is against: Today's is part of yesterday.
	const compareHeading = `vs ${
		sameTimeOfDay ? previousLabel(previousDays, true) : "previous"
	} (${measure})`;
	const rowProps = {
		measure,
		total,
		comparedTo: previousLabel(previousDays, sameTimeOfDay),
	};
	return (
		<Card
			label="By model"
			id={SECTION_IDS.byModel}
			style={{ padding: 0, overflow: "hidden" }}
		>
			<div style={{ padding: "1.25rem 1.5rem 0.5rem" }}>
				<div
					style={{
						display: "flex",
						alignItems: "center",
						justifyContent: "space-between",
						flexWrap: "wrap",
						gap: "0.75rem",
					}}
				>
					<SectionHeader title="By Model" />
					{models.length > 0 && (
						<MeasureToggle
							label="Rank by"
							value={measure}
							onChange={setMeasure}
							options={RANK_OPTIONS}
						/>
					)}
				</div>
				<p
					style={{
						margin: "0.25rem 0 0",
						fontSize: "0.75rem",
						color: "var(--color-text-subtle)",
					}}
				>
					Models ranked over the window, each with its share of the measure
					picked. Models marked "no rate" have no published price, so their
					tokens count but their cost reads $0. Models marked "override" are
					priced from your own price-overrides.json. Models marked "list price"
					are priced at the model maker's list price because their provider has
					no price of its own here, so the provider's actual price can differ by
					10% or more. The bar under each cost shows what it went on, at the
					model's own rates.
				</p>
			</div>
			{models.length === 0 ? (
				<p
					style={{
						margin: 0,
						padding: "0 1.5rem 1.25rem",
						color: "var(--color-text-subtle)",
						fontSize: "0.8125rem",
					}}
				>
					No usage recorded in this window.
				</p>
			) : (
				<>
					<div
						style={{
							display: "flex",
							gap: "1.25rem",
							flexWrap: "wrap",
							padding: "0.5rem 1.5rem 1rem",
						}}
					>
						<KpiCard
							label="Responses"
							name="Responses in By model"
							value={formatInt(measureTotal(models, "responses"))}
							sub={windowLabel}
						/>
						<KpiCard
							label="Tokens"
							value={formatTokens(measureTotal(models, "tokens"))}
							sub={windowLabel}
						/>
					</div>
					<CostLegend />
					<div style={{ overflowX: "auto" }}>
						<table style={{ width: "100%", borderCollapse: "collapse" }}>
							<thead>
								<tr>
									<th
										style={{ ...TH, textAlign: "left", paddingLeft: "1.5rem" }}
									>
										Model
									</th>
									<MeasureHeader column="responses" measure={measure}>
										Responses
									</MeasureHeader>
									<MeasureHeader column="tokens" measure={measure}>
										Tokens
									</MeasureHeader>
									<MeasureHeader column="cost" measure={measure}>
										Notional cost
									</MeasureHeader>
									<MeasureHeader column={null} measure={measure}>
										Share
									</MeasureHeader>
									<MeasureHeader column={null} measure={measure} last>
										{compareHeading}
									</MeasureHeader>
								</tr>
							</thead>
							<tbody>
								{families.flatMap((family) => {
									const [only] = family.models;
									if (family.models.length === 1 && only) {
										return (
											<FigureRow
												key={only.key}
												label={labelFor(only.key)}
												name={labelFor(only.key)}
												figures={only}
												details={detailsFor(only.key)}
												before={previousOfModel(previous, only.key)}
												mix={mixOf([only])}
												{...rowProps}
											/>
										);
									}
									const open = openFamilies[family.name] === true;
									return [
										<FigureRow
											key={family.name}
											label={
												<FamilyToggle
													name={family.name}
													open={open}
													onToggle={() =>
														setOpenFamilies((prev) => ({
															...prev,
															[family.name]: !prev[family.name],
														}))
													}
												/>
											}
											name={spokenFamilyName(family, labelFor)}
											figures={family}
											details={detailsFor(family.name)}
											before={previousOfFamily(previous, family.name)}
											mix={mixOf(family.models)}
											{...rowProps}
										/>,
										...(open ? family.models : []).map((row) => (
											<FigureRow
												key={row.key}
												label={labelFor(row.key)}
												name={labelFor(row.key)}
												figures={row}
												details={detailsFor(row.key)}
												before={previousOfModel(previous, row.key)}
												mix={mixOf([row])}
												indent
												{...rowProps}
											/>
										)),
									];
								})}
							</tbody>
						</table>
					</div>
				</>
			)}
			{detail && (
				<ModelDetail
					key={open}
					title={detail.title}
					spokenTitle={detail.spokenTitle}
					rows={detail.rows}
					days={days}
					rates={rates}
					pricedTokens={pricedTokens}
					labelFor={labelFor}
					families={families}
					onSwitch={switchTo}
					onClose={() => setOpen(null)}
				/>
			)}
		</Card>
	);
}
