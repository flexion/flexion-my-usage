// The page's one request: the usage payload from the data route (see server.ts).
import { DAY_PARAM, DAY_PATH, type DayResponses } from "../usage-day";
import { DATA_PATH, type UsagePayload } from "../usage-payload";
import { SOURCE_PARAM } from "../usage-source";
import { type UsageVersion, VERSION_PATH } from "../usage-version";
import {
	CUSTOM_WINDOW,
	WINDOW_PARAM,
	type WindowSelection,
} from "../usage-window";

/** A non-2xx answer: its status, so the page can tell a refused request from a server that is down. */
export class UsageRequestError extends Error {
	constructor(
		message: string,
		readonly status: number,
	) {
		super(message);
	}
}

/**
 * Fetches the payload for one time window (or custom date range) and one source (null for all of them); rejects on a non-2xx status, naming it (or, for a 400, with the
 * reason the route gave), rather than parsing an error page.
 */
export async function loadUsage(
	fetchImpl: (url: string) => Promise<Response>,
	window: WindowSelection,
	source: string | null = null,
): Promise<UsagePayload> {
	const filter =
		source === null ? "" : `&${SOURCE_PARAM}=${encodeURIComponent(source)}`;
	const chosen =
		typeof window === "string"
			? window
			: `${CUSTOM_WINDOW}&from=${encodeURIComponent(window.from)}&to=${encodeURIComponent(window.to)}`;
	const res = await fetchImpl(
		`${DATA_PATH}?${WINDOW_PARAM}=${chosen}${filter}`,
	);
	if (!res.ok) {
		// A 400 is the route saying why it won't answer (a date range it can't read): that reason,
		// in its own words, is the message. Any other failure is named by its status.
		const reason = res.status === 400 ? (await res.text()).trim() : "";
		throw new UsageRequestError(
			reason === "" ? `couldn't load usage data (HTTP ${res.status})` : reason,
			res.status,
		);
	}
	return (await res.json()) as UsagePayload;
}

/**
 * The change check: the newest usage timestamp per source and the unreadable-database counts,
 * from the version route. Cheap on the
 * page's side, and the server answers it from a rescan, not from building a payload. Rejects on a
 * non-2xx status rather than parsing an error page.
 */
export async function loadVersion(
	fetchImpl: (url: string) => Promise<Response>,
): Promise<UsageVersion> {
	const res = await fetchImpl(VERSION_PATH);
	if (!res.ok) {
		throw new UsageRequestError(
			`couldn't check for new usage (HTTP ${res.status})`,
			res.status,
		);
	}
	return (await res.json()) as UsageVersion;
}

/**
 * One local calendar day's individual responses (the Daily Cost drawer's list), newest first,
 * for one source (null for all of them). Rejects on a non-2xx status rather than parsing an
 * error page.
 */
export async function loadDayResponses(
	fetchImpl: (url: string) => Promise<Response>,
	day: string,
	source: string | null = null,
): Promise<DayResponses> {
	const filter =
		source === null ? "" : `&${SOURCE_PARAM}=${encodeURIComponent(source)}`;
	const res = await fetchImpl(
		`${DAY_PATH}?${DAY_PARAM}=${encodeURIComponent(day)}${filter}`,
	);
	if (!res.ok) {
		throw new UsageRequestError(
			`couldn't load that day's responses (HTTP ${res.status})`,
			res.status,
		);
	}
	return (await res.json()) as DayResponses;
}
