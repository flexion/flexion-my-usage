// The schedule behind live refresh (myusage-gow.28): run a check every minute while the tab is
// visible, nothing while it is hidden, and one straight away on coming back. The browser's timer
// and tab visibility arrive through `PollEnv`, so the schedule is plain code driven by a
// hand-turned fake in tests and by main.tsx's real timer and `document` in the page.

/** How often the page asks whether new usage landed. */
export const POLL_INTERVAL_MS = 60_000;

export interface PollEnv {
	/** Runs `run` every `ms` until the returned function is called. */
	every(run: () => void, ms: number): () => void;
	/** Whether the tab is hidden right now. */
	hidden(): boolean;
	/** Calls `listener` whenever the tab is shown or hidden; the returned function detaches it. */
	onVisibilityChange(listener: () => void): () => void;
}

const nothing = () => {};

/**
 * Runs `check` every POLL_INTERVAL_MS while the tab is visible. Nothing is scheduled while it is
 * hidden (the timer is cancelled, not merely ignored); when it is shown again `check` runs at
 * once and the minute starts over. The first check is a minute after starting, not at once: the
 * page has just loaded. Returns a function that stops all of it.
 */
export function startPolling(env: PollEnv, check: () => void): () => void {
	let cancel = env.hidden() ? nothing : env.every(check, POLL_INTERVAL_MS);
	const detach = env.onVisibilityChange(() => {
		cancel();
		if (env.hidden()) {
			cancel = nothing;
			return;
		}
		check();
		cancel = env.every(check, POLL_INTERVAL_MS);
	});
	return () => {
		cancel();
		detach();
	};
}
