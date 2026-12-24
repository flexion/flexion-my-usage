// Calendar-aware x-axis ticks for the daily charts, after the forked dashboard's dateAxis: at 30
// and 90 bars a label per day overlaps itself, so most days go unlabeled, and the month
// boundaries - the labels that tell a reader where they are - are named and always kept.
//
// Days are read as YYYY-MM-DD text, never through Date, so the labels cannot shift with the
// reader's time zone.

/**
 * How many regular grid ticks one axis gets: what a ~700px chart fits before labels touch. Month
 * starts are kept on top of the grid, and a grid tick within the clearance of one is dropped
 * (the window's first tick is an ordinary grid tick, so it can go too). A 90-day window shows at
 * most one tick more than this, which the sweep in dateAxis.test.ts pins.
 */
export const MAX_AXIS_TICKS = 12;

const MONTHS = [
	"Jan",
	"Feb",
	"Mar",
	"Apr",
	"May",
	"Jun",
	"Jul",
	"Aug",
	"Sep",
	"Oct",
	"Nov",
	"Dec",
];

export interface DateAxis {
	/** The days to label, in window order: pass as the x axis's `ticks`. */
	ticks: string[];
	/** The label for one of `ticks`: pass as the x axis's `tickFormatter`. */
	format: (day: string) => string;
}

function parts(day: string): { year: string; month: string; date: number } {
	const [year, month, date] = day.split("-") as [string, string, string];
	return {
		year,
		month: MONTHS[Number(month) - 1] as string,
		date: Number(date),
	};
}

/**
 * Which of `days` (oldest first) to label, and how. Every `ceil(n / maxTicks)`th day is labeled
 * with its day of the month; a month's first day is always labeled, with the month's name (and
 * the year, for January); a day too close to one of those is dropped so the labels don't touch.
 * The window's first tick also names its month, unless it already does.
 */
export function dateAxis(
	days: string[],
	maxTicks: number = MAX_AXIS_TICKS,
): DateAxis {
	const step = Math.ceil(days.length / maxTicks);
	const clearance = Math.ceil(step / 2);
	const boundaries = days.flatMap((day, i) =>
		parts(day).date === 1 ? [i] : [],
	);
	const ticks = days.filter(
		(_, i) =>
			boundaries.includes(i) ||
			(i % step === 0 && boundaries.every((b) => Math.abs(i - b) >= clearance)),
	);

	const first = days[0];
	const format = (day: string): string => {
		const { year, month, date } = parts(day);
		if (date === 1) return month === "Jan" ? `${month} ${year}` : month;
		return day === first ? `${month} ${date}` : String(date);
	};
	return { ticks, format };
}
