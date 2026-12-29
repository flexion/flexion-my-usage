// An error boundary for one section of the page (myusage-gow.55). React unmounts the whole tree
// when a component throws while drawing, so without one a single section's failure (a figure of
// an unexpected shape, a bug) leaves a blank page. A boundary replaces just what it wraps with a
// card that keeps the section's title and anchor id (the section nav observes every section's id
// and would throw on a missing one) and says what happened, announced as an alert. A class
// component is the only way React lets a component catch a render error.
//
// It tries again when `resetKey` changes: the page passes the payload on show, a new object for
// every answer (another window, another source, a live refresh), so a section that draws from the
// next answer loses its message. Under the same key it stays on the message.
import { Component, type ReactNode } from "react";
import { Card } from "./Card";
import { SectionHeader } from "./SectionHeader";

type Props = {
	/** The section's heading, kept on the fallback card (and its name as a region). */
	title: string;
	/** The section's anchor id, kept on the fallback card so a nav link still lands on it. */
	id?: string;
	/** A new value (by Object.is) means a new answer: the boundary tries drawing again. */
	resetKey: unknown;
	/**
	 * What to draw, or a function that draws it. A function is called inside the boundary, so a
	 * throw while reading the figures a section is handed (not only while drawing them) is caught
	 * here too, not by whatever encloses this boundary.
	 */
	children: ReactNode | (() => ReactNode);
};

type State = {
	/** What was thrown, once something was: boxed, as anything at all can be thrown. */
	failure: { error: unknown } | null;
	/** The reset key the state was last seen under. */
	seenKey: unknown;
};

/** Calls `draw` while drawing, so a boundary above it catches what `draw` throws. */
function Drawn({ draw }: { draw: () => ReactNode }) {
	return <>{draw()}</>;
}

/** An Error's own message, or anything else as text. */
function thrownText(error: unknown): string {
	return error instanceof Error ? error.message : String(error);
}

export class ErrorBoundary extends Component<Props, State> {
	override state: State = { failure: null, seenKey: this.props.resetKey };

	static getDerivedStateFromError(error: unknown): Pick<State, "failure"> {
		return { failure: { error } };
	}

	static getDerivedStateFromProps(props: Props, state: State): State | null {
		return Object.is(props.resetKey, state.seenKey)
			? null
			: { failure: null, seenKey: props.resetKey };
	}

	override render() {
		const { title, id, children } = this.props;
		const { failure } = this.state;
		if (failure === null) {
			return typeof children === "function" ? (
				<Drawn draw={children} />
			) : (
				children
			);
		}
		return (
			<Card label={title} id={id}>
				<SectionHeader title={title} />
				<div
					role="alert"
					style={{
						marginTop: "0.75rem",
						padding: "0.625rem 0.875rem",
						background: "var(--color-error-bg)",
						border: "1px solid var(--color-error)",
						borderRadius: "var(--radius-lg)",
						fontSize: "0.8125rem",
					}}
				>
					<p style={{ margin: 0, fontWeight: 600 }}>
						This section could not be drawn.
					</p>
					<p style={{ margin: "0.25rem 0 0" }}>{thrownText(failure.error)}</p>
					<p style={{ margin: "0.25rem 0 0" }}>
						The rest of the page is unaffected.
					</p>
				</div>
			</Card>
		);
	}
}
