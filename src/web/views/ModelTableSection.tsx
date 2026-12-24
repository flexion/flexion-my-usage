// Per-model table for the window, ported from the forked dashboard's By Model section. Its
// cost-composition bar and previous-period delta need per-bucket token splits and a comparison
// period the data route doesn't carry, so the row here is model, tokens, share and notional
// cost - with the same "not real spend" badge treatment that dashboard gave subscription rows,
// reused for models no published rate covered. Models are grouped into families (see
// modelFamily): a family with several versions is one collapsed row with summed figures and a
// toggle that reveals its versions; a family of one model is just that model's plain row.
// Which families are open is local state keyed by family name, so it survives a re-rank.
import { type CSSProperties, type ReactNode, useState } from "react";
import { Card } from "../components/Card";
import { SectionHeader } from "../components/SectionHeader";
import { formatCurrency, formatTokens } from "../lib/formatters";
import { groupModelFamilies } from "../lib/modelFamily";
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

/** One table row. `label` is the first cell's content; `indent` nests a version under its family. */
function FigureRow({
	label,
	figures,
	totalCost,
	indent = false,
}: {
	label: ReactNode;
	figures: Pick<ModelRow, "tokens" | "notionalCost" | "unpricedTokens">;
	totalCost: number;
	indent?: boolean;
}) {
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
			</td>
			<td style={{ ...TD, color: "var(--color-text-muted)" }}>
				{formatTokens(figures.tokens)}
			</td>
			<td style={{ ...TD, color: "var(--color-text-muted)" }}>
				{sharePct(figures.notionalCost, totalCost)}
			</td>
			<td
				style={{
					...TD,
					paddingRight: "1.5rem",
					color: "var(--color-accent-light)",
					fontWeight: 600,
				}}
			>
				{formatCurrency(figures.notionalCost)}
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

export function ModelTableSection({
	models,
	labelFor,
}: {
	/** Ranked, largest cost first (see rankModels). */
	models: ModelRow[];
	labelFor: (key: string) => string;
}) {
	const [openFamilies, setOpenFamilies] = useState<Record<string, boolean>>({});
	const totalCost = models.reduce((sum, row) => sum + row.notionalCost, 0);
	return (
		<Card
			label="By model"
			id={SECTION_IDS.byModel}
			style={{ padding: 0, overflow: "hidden" }}
		>
			<div style={{ padding: "1.25rem 1.5rem 0.5rem" }}>
				<SectionHeader title="By Model" />
				<p
					style={{
						margin: "0.25rem 0 0",
						fontSize: "0.75rem",
						color: "var(--color-text-subtle)",
					}}
				>
					Notional cost per model over the window. Models marked "no rate" have
					no published price, so their tokens count but their cost reads $0.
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
				<div style={{ overflowX: "auto" }}>
					<table style={{ width: "100%", borderCollapse: "collapse" }}>
						<thead>
							<tr>
								<th style={{ ...TH, textAlign: "left", paddingLeft: "1.5rem" }}>
									Model
								</th>
								<th style={TH}>Tokens</th>
								<th style={TH}>Share</th>
								<th style={{ ...TH, paddingRight: "1.5rem" }}>Notional cost</th>
							</tr>
						</thead>
						<tbody>
							{groupModelFamilies(models).flatMap((family) => {
								const [only] = family.models;
								if (family.models.length === 1 && only) {
									return (
										<FigureRow
											key={only.key}
											label={labelFor(only.key)}
											figures={only}
											totalCost={totalCost}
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
										figures={family}
										totalCost={totalCost}
									/>,
									...(open ? family.models : []).map((row) => (
										<FigureRow
											key={row.key}
											label={labelFor(row.key)}
											figures={row}
											totalCost={totalCost}
											indent
										/>
									)),
								];
							})}
						</tbody>
					</table>
				</div>
			)}
		</Card>
	);
}
