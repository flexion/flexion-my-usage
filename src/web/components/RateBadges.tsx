// The marks a model carries where it is listed (the By Model table's rows and the model drawer):
// "no rate" for tokens no published rate covered, "override" for a price from the local
// price-overrides.json, "list price" for a price taken from the model maker's list because the
// provider has no rule of its own.
import { formatTokens } from "../lib/formatters";

export function NoRateBadge({ tokens }: { tokens: number }) {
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

export function OverrideBadge() {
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

export function ListPriceBadge() {
	return (
		<span
			title="Priced at the model maker's list price. This provider's own price can differ by 10% or more."
			style={{
				marginLeft: 8,
				fontSize: "0.62rem",
				fontFamily: "var(--font-sans)",
				fontWeight: 600,
				letterSpacing: "0.05em",
				textTransform: "uppercase",
				padding: "1px 6px",
				borderRadius: 4,
				border: "1px solid var(--color-border-strong)",
				color: "var(--color-text-muted)",
				verticalAlign: "middle",
			}}
		>
			list price
		</span>
	);
}
