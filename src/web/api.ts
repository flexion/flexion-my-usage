// The page's one request: the usage payload from the data route (see server.ts).
import { DATA_PATH, type UsagePayload } from "../usage-payload";
import { type UsageWindow, WINDOW_PARAM } from "../usage-window";

/**
 * Fetches the payload for one time window; rejects on a non-2xx status, naming it, rather than
 * parsing an error page.
 */
export async function loadUsage(
	fetchImpl: (url: string) => Promise<Response>,
	window: UsageWindow,
): Promise<UsagePayload> {
	const res = await fetchImpl(`${DATA_PATH}?${WINDOW_PARAM}=${window}`);
	if (!res.ok) {
		throw new Error(`couldn't load usage data (HTTP ${res.status})`);
	}
	return (await res.json()) as UsagePayload;
}
