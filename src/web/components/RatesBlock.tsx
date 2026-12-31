// The rates a model, or each version of a family, was priced with (myusage-gow.51): a small table
// in USD per million tokens and one line on where they came from, so a person can check a cost by
// hand. The rate cards are the data route's, as of the page's last load of its numbers; an edited
// overrides file shows after the page is reloaded.
import { type CSSProperties, Fragment, type ReactNode } from "react";
import { overrideKeyText } from "../../price-overrides-starter";
import type { RateCard, RatesPerMillion } from "../../usage-payload";
import { formatInt, formatRate } from "../lib/formatters";
import type { ModelRow } from "../lib/modelStacks";

const NOTE: CSSProperties = {
	margin: "0.35rem 0 0",
	fontSize: "0.75rem",
	color: "var(--color-text-subtle)",
};

const TH: CSSProperties = {
	padding: "0.2rem 0.5rem 0.2rem 0",
	fontSize: "0.75rem",
	fontWeight: 400,
	textAlign: "left",
	color: "var(--color-text-subtle)",
};

const TD: CSSProperties = {
	padding: "0.2rem 0",
	fontFamily: "var(--font-mono)",
	fontSize: "0.8125rem",
	textAlign: "right",
};

/** What each rate reads when the entry has none: reasoning is billed as output, the others are unpriced. */
const NONE = "none";
const BILLED_AS_OUTPUT = "billed as output";

function rateRows(rates: Omit<RatesPerMillion, "tiers">): [string, string][] {
	const shown = (rate: number | null, none: string) =>
		rate === null ? none : formatRate(rate);
	return [
		["Input", formatRate(rates.input)],
		["Cache read", shown(rates.cacheRead, NONE)],
		["Cache write", shown(rates.cacheWrite, NONE)],
		...(rates.cacheWrite1h === undefined
			? []
			: [
					["Cache write (1 hour)", formatRate(rates.cacheWrite1h)] as [
						string,
						string,
					],
				]),
		["Output", formatRate(rates.output)],
		["Reasoning", shown(rates.reasoning, BILLED_AS_OUTPUT)],
	];
}

/** Where the rates came from, in words. */
function sourceOf(card: RateCard): ReactNode {
	const key = <code>{card.tableKey}</code>;
	if (card.overridden && card.tableKey !== null) {
		return (
			<>
				Rates from your price-overrides.json, with the rest from price table
				entry {key}.
			</>
		);
	}
	if (card.overridden) return <>Rates from your price-overrides.json.</>;
	if (card.listPrice) {
		return (
			<>
				Rates from price table entry {key}, the model maker&apos;s list price:
				this provider has no price of its own.
			</>
		);
	}
	return (
		<>Rates from price table entry {key}, this provider&apos;s own price.</>
	);
}

function RateTable({
	name,
	rates,
}: {
	/** The table's accessible name, up to the units. */
	name: string;
	rates: Omit<RatesPerMillion, "tiers">;
}) {
	return (
		<table
			aria-label={`${name}, USD per million tokens`}
			style={{ borderCollapse: "collapse" }}
		>
			<thead>
				<tr>
					<th scope="col" style={TH}>
						Rate
					</th>
					<th scope="col" style={{ ...TH, textAlign: "right" }}>
						USD per million tokens
					</th>
				</tr>
			</thead>
			<tbody>
				{rateRows(rates).map(([name, value]) => (
					<tr key={name}>
						<th scope="row" style={TH}>
							{name}
						</th>
						<td style={TD}>{value}</td>
					</tr>
				))}
			</tbody>
		</table>
	);
}

function ModelRates({
	label,
	card,
	titled,
}: {
	label: string;
	card: RateCard;
	/** Whether the block is headed by the version's name (a family has one block per version). */
	titled: boolean;
}) {
	const { rates } = card;
	return (
		<div style={{ margin: "0 0 0.75rem" }}>
			{titled && (
				<h5
					style={{
						margin: "0.5rem 0 0.25rem",
						fontSize: "0.8125rem",
						fontFamily: "var(--font-mono)",
					}}
				>
					{label}
				</h5>
			)}
			{rates === null ? (
				<p style={NOTE}>
					No published rate. To price it, add{" "}
					<code>{overrideKeyText(card)}</code> to price-overrides.json, with
					each rate in USD per million tokens; the Needs pricing section has a
					starter file.
				</p>
			) : (
				<>
					<RateTable name={`Rates for ${label}`} rates={rates} />
					{rates.tiers?.map((tier) => (
						<Fragment key={tier.threshold}>
							<p style={NOTE}>
								A response whose input, cache read and cache write tokens add up
								to more than {formatInt(tier.threshold)} is priced, all of its
								tokens, at:
							</p>
							<RateTable
								name={`Rates above ${formatInt(tier.threshold)} tokens for ${label}`}
								rates={tier}
							/>
						</Fragment>
					))}
					{rates.cacheRead === null && (
						<p style={NOTE}>
							No cache read rate: responses with cache read tokens are unpriced.
						</p>
					)}
					{rates.cacheWrite === null && (
						<p style={NOTE}>
							No cache write rate: responses with cache write tokens are
							unpriced.
						</p>
					)}
					<p style={NOTE}>{sourceOf(card)}</p>
				</>
			)}
		</div>
	);
}

/** One block per model in `rows` that has a rate card; nothing for a model the payload has none for. */
export function RatesBlock({
	rows,
	rates,
	labelFor,
}: {
	/** The model's row, or a family's version rows. */
	rows: ModelRow[];
	/** The data route's rate cards. */
	rates: RateCard[];
	labelFor: (key: string) => string;
}) {
	const blocks = rows.flatMap((row) =>
		rates
			.filter(
				(card) => card.provider === row.provider && card.model === row.model,
			)
			.map((card) => ({ key: row.key, label: labelFor(row.key), card })),
	);
	if (blocks.length === 0) return null;
	return (
		<section aria-label="Rates">
			<h4 style={{ margin: "1rem 0 0.25rem", fontSize: "0.8125rem" }}>Rates</h4>
			{blocks.map(({ key, label, card }) => (
				<ModelRates
					key={key}
					label={label}
					card={card}
					titled={rows.length > 1}
				/>
			))}
		</section>
	);
}
