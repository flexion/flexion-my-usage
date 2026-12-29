// Per-model ranking for the window, ported from the forked dashboard's By Model view. The
// reader picks the measure the models are ranked by (cost, tokens or responses); each row shows
// its share of that measure's window total as a bar and a percentage, and two KPIs above the
// table give the window's invocations (responses) and tokens. The dashboard's cost-composition
// bar and previous-period delta need per-bucket token splits and a comparison period the data
// route doesn't carry, so they stay out; the same "not real spend" badge treatment that
// dashboard gave subscription rows is reused for models no published rate covered. Models are
// grouped into families (see modelFamily): a family with several versions is one collapsed row
// with summed figures and a toggle that reveals its versions; a family of one model is just that
// model's plain row. Which families are open is local state keyed by family name, so it survives
// a re-rank, and so does the chosen measure.
import { type CSSProperties, type ReactNode, useState } from "react";
import type { DayBucket } from "../../usage-payload";
import { Card } from "../components/Card";
import { KpiCard } from "../components/KpiCard";
import { MeasureToggle, type ToggleOption } from "../components/MeasureToggle";
import { SectionHeader } from "../components/SectionHeader";
import { formatCurrency, formatInt, formatTokens } from "../lib/formatters";
import { groupModelFamilies } from "../lib/modelFamily";
import {
	measureTotal,
	measureValue,
	type RankFigures,
	type RankMeasure,
	rankBy,
	shareOf,
} from "../lib/modelRanking";
import type { ModelRow } from "../lib/modelStacks";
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

const RANK_OPTIONS: ToggleOption<RankMeasure>[] = [
	{ value: "cost", label: "Cost" },
	{ value: "tokens", label: "Tokens" },
	{ value: "responses", label: "Responses" },
];

/** `part` as a percentage of `whole`, one decimal; "-" when there's no whole to divide. */
export function sharePct(part: number, whole: number): string {
	return whole > 0 ? `${((part / whole) * 100).toFixed(1)}%` : "-";
}

function NoRateBadge({ tokens }: { tokens: number }) {
	return (
		<span
			title={`${formatTokens(tokens)} tokens had no published rate`}
			style={{
				marginLeft: 8,
				fontSize: "0.62rem",
				fontFamily: "var(--font-sans)",
				fontWeight: 600,
				letterSpacing: "0.05em",
				textTransform: "uppercase",
				padding: "1px 6px",
				borderRadius: 4,
				border: "1px solid var(--color-warning)",
				color: "var(--color-warning)",
				verticalAlign: "middle",
			}}
		>
			no rate
		</span>
	);
}

function OverrideBadge() {
	return (
		<span
			title="Priced from your local price-overrides.json"
			style={{
				marginLeft: 8,
				fontSize: "0.62rem",
				fontFamily: "var(--font-sans)",
				fontWeight: 600,
				letterSpacing: "0.05em",
				textTransform: "uppercase",
				padding: "1px 6px",
				borderRadius: 4,
				border: "1px solid var(--color-accent-light)",
				color: "var(--color-accent-text)",
				verticalAlign: "middle",
			}}
		>
			override
		</span>
	);
}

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
 * One table row. `label` is the first cell's content and `name` its plain-text name (for the
 * bar's accessible label); `indent` nests a version under its family.
 */
function FigureRow({
	label,
	name,
	figures,
	measure,
	total,
	indent = false,
}: {
	label: ReactNode;
	name: string;
	figures: RankFigures & Pick<ModelRow, "unpricedTokens" | "overridden">;
	measure: RankMeasure;
	/** The window's total of `measure`, which every row's share divides by. */
	total: number;
	indent?: boolean;
}) {
	const value = measureValue(figures, measure);
	return (
		<tr>
			<td
				style={{
					...TD,
					textAlign: "left",
					paddingLeft: indent ? "2.75rem" : "1.5rem",
					maxWidth: 320,
					overflow: "hidden",
					textOverflow: "ellipsis",
					whiteSpace: "nowrap",
				}}
			>
				{label}
				{figures.unpricedTokens > 0 && (
					<NoRateBadge tokens={figures.unpricedTokens} />
				)}
				{figures.overridden && <OverrideBadge />}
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
			</td>
			<td style={{ ...TD, paddingRight: "1.5rem" }}>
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
	models,
	labelFor,
	windowLabel,
}: {
	/** Every day of the window: the model drawer draws its series from them. */
	days: DayBucket[];
	/** Every model with usage in the window, in any order: the section ranks them itself. */
	models: ModelRow[];
	labelFor: (key: string) => string;
	windowLabel: string;
}) {
	const [measure, setMeasure] = useState<RankMeasure>("cost");
	const [openFamilies, setOpenFamilies] = useState<Record<string, boolean>>({});
	const total = measureTotal(models, measure);
	const rowProps = { measure, total };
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
					priced from your own price-overrides.json.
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
							label="Invocations"
							value={formatInt(measureTotal(models, "responses"))}
							sub={windowLabel}
						/>
						<KpiCard
							label="Tokens"
							value={formatTokens(measureTotal(models, "tokens"))}
							sub={windowLabel}
						/>
					</div>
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
									<MeasureHeader column={null} measure={measure} last>
										Share
									</MeasureHeader>
								</tr>
							</thead>
							<tbody>
								{groupModelFamilies(rankBy(models, measure), measure).flatMap(
									(family) => {
										const [only] = family.models;
										if (family.models.length === 1 && only) {
											return (
												<FigureRow
													key={only.key}
													label={labelFor(only.key)}
													name={labelFor(only.key)}
													figures={only}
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
												name={family.name}
												figures={family}
												{...rowProps}
											/>,
											...(open ? family.models : []).map((row) => (
												<FigureRow
													key={row.key}
													label={labelFor(row.key)}
													name={labelFor(row.key)}
													figures={row}
													indent
													{...rowProps}
												/>
											)),
										];
									},
								)}
							</tbody>
						</table>
					</div>
				</>
			)}
		</Card>
	);
}
