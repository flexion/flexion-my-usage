// The drawers' list of models: each with its tokens (and how many had no published price) and its
// notional cost, in the order given. A session's drawer also says how many responses each made.

import { formatCurrency, formatInt, formatTokens } from "../lib/formatters";
import type { ModelRow } from "../lib/modelStacks";

export function ModelList({
	models,
	labelFor,
	showResponses = false,
	label = "Models",
}: {
	models: ModelRow[];
	labelFor: (key: string) => string;
	showResponses?: boolean;
	/** The list's accessible name. */
	label?: string;
}) {
	return (
		<ul aria-label={label} style={{ listStyle: "none", margin: 0, padding: 0 }}>
			{models.map((row) => (
				<li
					key={row.key}
					style={{
						display: "flex",
						alignItems: "center",
						gap: "0.75rem",
						padding: "0.15rem 0",
					}}
				>
					<span
						style={{
							flex: 1,
							minWidth: 0,
							overflow: "hidden",
							textOverflow: "ellipsis",
							whiteSpace: "nowrap",
							fontFamily: "var(--font-mono)",
							color: "var(--color-text-muted)",
						}}
					>
						{labelFor(row.key)}
					</span>
					{showResponses && (
						<span className="tabular-nums">
							{formatInt(row.responses)} responses
						</span>
					)}
					<span className="tabular-nums">
						{formatTokens(row.tokens)} tokens
						{row.unpricedTokens > 0 &&
							` (${formatTokens(row.unpricedTokens)} unpriced)`}
					</span>
					<span
						className="tabular-nums"
						style={{
							fontWeight: 600,
							minWidth: "5rem",
							textAlign: "right",
						}}
					>
						{formatCurrency(row.notionalCost)}
					</span>
				</li>
			))}
		</ul>
	);
}
