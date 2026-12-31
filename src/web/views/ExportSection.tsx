// Export for the window: three downloads of the usage on the page. Download CSV saves one row per day,
// source, provider and model; Download summary by model saves one row per source, provider and model
// with a TOTAL row; Download projects CSV saves one row per project folder with a TOTAL row (ported from the forked dashboard's team cost export, for one person). The files are
// built here, in the browser, from the data already loaded; saving one is the `save` the page was
// given, and nothing is sent anywhere.
import type { CSSProperties } from "react";
import type { ProjectTotals, UsageRow } from "../../usage-payload";
import { Card } from "../components/Card";
import { SectionHeader } from "../components/SectionHeader";
import { ON_ACCENT } from "../lib/chartTheme";
import {
	projectsCsv,
	projectsFilename,
	summaryCsv,
	summaryFilename,
	usageCsv,
} from "../lib/csv";
import { SECTION_IDS } from "../sections";

const NOTE: CSSProperties = {
	margin: "0.25rem 0 0",
	fontSize: "0.75rem",
	color: "var(--color-text-subtle)",
};

const BUTTON: CSSProperties = {
	padding: "0.4rem 0.9rem",
	fontSize: "0.8125rem",
	fontWeight: 500,
	fontFamily: "var(--font-sans)",
	background: "var(--color-accent)",
	color: ON_ACCENT,
	border: "none",
	borderRadius: "var(--radius-md)",
	cursor: "pointer",
};

export function ExportSection({
	rows,
	projects,
	filename,
	windowLabel,
	save,
}: {
	/** The window's usage per day, source, provider and model, as the data route sends it. */
	rows: UsageRow[];
	/** The window's usage per project folder, as the data route sends it. */
	projects: ProjectTotals[];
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
						responses, the five token counts, notional cost and unpriced_tokens
						(how many of its tokens had no price: a row with unpriced tokens has
						a cost which leaves them out). The summary by model adds each
						source, provider and model up over the window, largest cost first,
						with a TOTAL row. The projects file has one row per project folder:
						the project name the table shows, the full path, responses, tokens
						and notional cost, largest cost first, with a TOTAL row. Every file
						is built in this page from the data above, so nothing is sent
						anywhere.
					</p>
					<div
						style={{
							display: "flex",
							flexWrap: "wrap",
							gap: "0.5rem",
							marginTop: "0.75rem",
						}}
					>
						<button
							type="button"
							onClick={() => save(filename, usageCsv(rows))}
							style={BUTTON}
						>
							Download CSV
						</button>
						<button
							type="button"
							onClick={() => save(summaryFilename(filename), summaryCsv(rows))}
							style={BUTTON}
						>
							Download summary by model CSV
						</button>
						<button
							type="button"
							onClick={() =>
								save(projectsFilename(filename), projectsCsv(projects))
							}
							style={BUTTON}
						>
							Download projects CSV
						</button>
					</div>
				</>
			)}
		</Card>
	);
}
