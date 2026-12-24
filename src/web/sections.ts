// The page's sections, in page order: the one registry both the sections (for their anchor ids)
// and the nav (for its links, in this order) read from, ported from the forked dashboard's
// per-person section registry. Adding a section means one entry here plus giving the section
// that id.

export const SECTION_IDS = {
	overview: "overview",
	dailyCost: "daily-cost",
	distribution: "distribution",
	byModel: "by-model",
	needsPricing: "needs-pricing",
	projects: "projects",
	sessions: "sessions",
	efficiency: "efficiency",
	skills: "skills",
	latency: "latency",
	export: "export",
} as const;

export type Section = { id: string; label: string };

export const SECTIONS: readonly Section[] = [
	{ id: SECTION_IDS.overview, label: "Overview" },
	{ id: SECTION_IDS.dailyCost, label: "Daily cost" },
	{ id: SECTION_IDS.distribution, label: "Distribution" },
	{ id: SECTION_IDS.byModel, label: "By model" },
	{ id: SECTION_IDS.needsPricing, label: "Needs pricing" },
	{ id: SECTION_IDS.projects, label: "Projects" },
	{ id: SECTION_IDS.sessions, label: "Sessions" },
	{ id: SECTION_IDS.efficiency, label: "Efficiency" },
	{ id: SECTION_IDS.skills, label: "Skills" },
	{ id: SECTION_IDS.latency, label: "Response latency" },
	{ id: SECTION_IDS.export, label: "Export" },
];

/**
 * How far above a section the browser stops when it scrolls to its anchor: more than the sticky
 * nav is tall, so the section's heading lands below the bar instead of under it.
 */
export const SECTION_SCROLL_MARGIN = "4rem";
