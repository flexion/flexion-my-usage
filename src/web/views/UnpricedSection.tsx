// Models with no published price, ported from the forked dashboard's NeedsPricing view: which
// models' usage the cost figures could not price, and how many tokens that was. Those tokens are
// in every total but their cost reads $0, so without this a missing price would look like free
// usage. A window where everything priced says so rather than rendering an empty table.
import type { CSSProperties } from "react";
import {
	overrideKeyText,
	starterOverrides,
} from "../../price-overrides-starter";
import type { UnpricedModel } from "../../usage-payload";
import { Card } from "../components/Card";
import { SectionHeader } from "../components/SectionHeader";
import { TableScroller } from "../components/TableScroller";
import { formatTokens } from "../lib/formatters";
import { modelKey } from "../lib/modelStacks";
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

const NOTE: CSSProperties = {
	margin: "0.25rem 0 0",
	fontSize: "0.75rem",
	color: "var(--color-text-subtle)",
};

const STARTER: CSSProperties = {
	display: "block",
	boxSizing: "border-box",
	width: "100%",
	marginTop: "0.75rem",
	padding: "0.75rem",
	fontFamily: "var(--font-mono)",
	fontSize: "0.8125rem",
	color: "var(--color-text)",
	background: "var(--color-surface)",
	border: "1px solid var(--color-border)",
	borderRadius: "0.375rem",
	resize: "vertical",
};

export function UnpricedSection({
	models,
	labelFor,
}: {
	/** Largest unpriced token total first (see unpricedModels). */
	models: UnpricedModel[];
	labelFor: (key: string) => string;
}) {
	return (
		<Card label="Needs pricing" id={SECTION_IDS.needsPricing}>
			<SectionHeader title="Needs pricing" />
			{models.length === 0 ? (
				<p style={NOTE}>Every model in this window has a published price.</p>
			) : (
				<>
					<p style={NOTE}>
						Some or all of these models' usage had no published rate, so that
						usage's cost is not counted: its tokens are in the totals, with a
						cost of $0.
					</p>
					<p style={NOTE}>
						To price them, put a price-overrides.json beside the cached price
						table, with each rate in USD per million tokens; the README's Price
						overrides section has the details. Each model's key below is what
						the file needs, ready to select and copy. A model whose responses
						also used cache tokens needs cacheRead and cacheWrite rates beside
						input and output, or those responses stay unpriced; the starter
						leaves the two out, so add them.
					</p>
					<TableScroller name="Models needing a price">
						<table
							aria-label="Models needing a price"
							style={{
								width: "100%",
								borderCollapse: "collapse",
							}}
						>
							<thead>
								<tr>
									<th style={{ ...TH, textAlign: "left" }}>Model</th>
									<th style={{ ...TH, textAlign: "left" }}>Override key</th>
									<th style={TH}>Unpriced tokens</th>
								</tr>
							</thead>
							<tbody>
								{models.map((row) => (
									<tr key={modelKey(row)}>
										<td style={{ ...TD, textAlign: "left" }}>
											{labelFor(modelKey(row))}
										</td>
										<td style={{ ...TD, textAlign: "left" }}>
											{overrideKeyText(row)}
										</td>
										<td style={TD}>{formatTokens(row.tokens)}</td>
									</tr>
								))}
							</tbody>
						</table>
					</TableScroller>
					<textarea
						readOnly
						aria-label="Starter price-overrides file"
						style={STARTER}
						rows={models.length * 4 + 2}
						value={starterOverrides(models)}
					/>
				</>
			)}
		</Card>
	);
}
