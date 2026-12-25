// A hand-driven PollEnv for tests (myusage-gow.28): no real timer, no real document. A test
// "lets a minute pass" with `tick()` and "switches tabs" with `setHidden()`.
import type { PollEnv } from "./livePolling";

export interface FakePollEnv {
	env: PollEnv;
	/** Runs every interval that is currently scheduled, once, as the browser would after one period. */
	tick(): void;
	/** Switches the tab hidden or visible and tells every listener, as the visibilitychange event does. */
	setHidden(hidden: boolean): void;
	/** The period (ms) of each interval that is scheduled right now. */
	scheduled(): number[];
	/** How many visibility listeners are attached right now. */
	listeners(): number;
}

export function fakePollEnv(startHidden = false): FakePollEnv {
	let hidden = startHidden;
	const timers = new Set<{ run: () => void; ms: number }>();
	const listeners = new Set<() => void>();
	return {
		env: {
			every(run, ms) {
				const timer = { run, ms };
				timers.add(timer);
				return () => {
					timers.delete(timer);
				};
			},
			hidden: () => hidden,
			onVisibilityChange(listener) {
				listeners.add(listener);
				return () => {
					listeners.delete(listener);
				};
			},
		},
		tick() {
			for (const timer of [...timers]) timer.run();
		},
		setHidden(next) {
			hidden = next;
			for (const listener of [...listeners]) listener();
		},
		scheduled: () => [...timers].map((timer) => timer.ms),
		listeners: () => listeners.size,
	};
}
