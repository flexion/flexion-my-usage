// The page's one request: the usage payload from the data route (see server.ts).
import { DATA_PATH, type UsagePayload } from "../usage-payload";
import { SOURCE_PARAM } from "../usage-source";
import { type UsageWindow, WINDOW_PARAM } from "../usage-window";

/**
 * Fetches the payload for one time window and one source (null for all of them); rejects on a non-2xx status, naming it, rather than
 * parsing an error page.
 */
export async function loadUsage(
	fetchImpl: (url: string) => Promise<Response>,
	window: UsageWindow,
	source: string | null = null,
): Promise<UsagePayload> {
	const filter =
		source === null ? "" : `&${SOURCE_PARAM}=${encodeURIComponent(source)}`;
	const res = await fetchImpl(
		`${DATA_PATH}?${WINDOW_PARAM}=${window}${filter}`,
	);
	if (!res.ok) {
		throw new Error(`couldn't load usage data (HTTP ${res.status})`);
	}
	return (await res.json()) as UsagePayload;
}
