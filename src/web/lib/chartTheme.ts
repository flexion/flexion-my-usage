// Shared recharts theme, ported from the forked dashboard. Spread these onto chart components
// so every axis, grid and tooltip on the page reads the same.

export const CHART_COLORS = {
	accent: "#8b5cf6", // violet-500 - primary bar color
	selected: "#a78bfa", // violet-400 - the day whose detail is open
	grid: "rgba(148,163,184,0.08)",
	axis: "#475569", // slate-600
	tickText: "#7c8ba1", // slate-400 darkened: 5.37:1 on the card, 4.86:1 on surface-2, AA for small text
};

export const AXIS_STYLE = {
	tick: {
		fill: CHART_COLORS.tickText,
		fontSize: 11,
		fontFamily: "var(--font-sans)",
	},
	axisLine: { stroke: CHART_COLORS.axis },
	tickLine: { stroke: CHART_COLORS.axis },
};

/** The width of a y axis in dollars: wide enough for "$123,456.78", which a narrower axis cuts off. */
export const MONEY_AXIS_WIDTH = 84;

export const GRID_STYLE = {
	stroke: CHART_COLORS.grid,
	strokeDasharray: "3 3",
};

/** The hover band behind the day under the cursor. */
export const TOOLTIP_CURSOR = { fill: "rgba(255,255,255,0.04)" };

/** The line at the day under the cursor on an area chart, which has no bar to shade. */
export const AREA_CURSOR = { stroke: "rgba(255,255,255,0.25)" };

// A colorblind-friendly palette for stacked bars - 8 distinct hues + Other.
export const STACK_COLORS = [
	"#8b5cf6",
	"#06b6d4",
	"#f59e0b",
	"#ec4899",
	"#10b981",
	"#3b82f6",
	"#ef4444",
	"#eab308",
];
export const OTHER_COLOR = "#64748b";

/** The p90 reference line and its label on the distribution histogram (the warning amber). */
export const P90_COLOR = "#f59e0b";

/**
 * The Daily chart's previous-period average line, drawn dashed, and the Distribution histogram's
 * Mean mark and label: light slate, 4.5:1 or better on the card surfaces (the label's text needs
 * it; the line's 3:1 is cleared by the same margin).
 */
export const REFERENCE_COLOR = "#cbd5e1";

/**
 * The Daily chart's line for this window's own average, drawn solid beside the dashed
 * REFERENCE_COLOR one: a sky blue, 3:1 or better on the card surfaces as a graphic must be.
 */
export const THIS_PERIOD_COLOR = "#7dd3fc";

/** Text on an accent fill: the selected toggle option and the Download button. */
export const ON_ACCENT = "#ffffff";
