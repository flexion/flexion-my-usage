// Export for the window: a Download CSV button that saves the usage on the page, one row per day,
// source, provider and model, as a file (ported from the forked dashboard's team cost export, for one
// person). The file is built here, in the browser, from the data already loaded; saving it is the
// `save` the page was given, and nothing is sent anywhere.
import type { CSSProperties } from "react";
import type { UsageRow } from "../../usage-payload";
import { Card } from "../components/Card";
import { SectionHeader } from "../components/SectionHeader";
import { ON_ACCENT } from "../lib/chartTheme";
import { usageCsv } from "../lib/csv";
import { SECTION_IDS } from "../sections";

const NOTE: CSSProperties = {
	margin: "0.25rem 0 0",
	fontSize: "0.75rem",
	color: "var(--color-text-subtle)",
};

export function ExportSection({
	rows,
	filename,
	windowLabel,
	save,
}: {
	/** The window's usage per day, source, provider and model, as the data route sends it. */
	rows: UsageRow[];
	filename: string;
	windowLabel: string;
	save: (filename: string, text: string) => void;
}) {
	return (
		<Card label="Export" id={SECTION_IDS.export}>
			<SectionHeader title="Export" />
			{rows.length === 0 ? (
				<p style={NOTE}>No usage recorded in this window.</p>
			) : (
				<>
					<p style={NOTE}>
						{windowLabel}: one row per day, source, provider and model, with its
						responses, the five token counts and notional cost. The file is
						built in this page from the data above, so nothing is sent anywhere.
					</p>
					<button
						type="button"
						onClick={() => save(filename, usageCsv(rows))}
						style={{
							marginTop: "0.75rem",
							padding: "0.4rem 0.9rem",
							fontSize: "0.8125rem",
							fontWeight: 500,
							fontFamily: "var(--font-sans)",
							background: "var(--color-accent)",
							color: ON_ACCENT,
							border: "none",
							borderRadius: "var(--radius-md)",
							cursor: "pointer",
						}}
					>
						Download CSV
					</button>
				</>
			)}
		</Card>
	);
}
