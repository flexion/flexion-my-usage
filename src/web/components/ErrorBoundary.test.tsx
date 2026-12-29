// @vitest-environment jsdom
import { cleanup, render, screen, within } from "@testing-library/react";
import { useEffect } from "react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { expectNoAxeViolations } from "../a11y.fixtures.js";
import { holdCaughtErrorReports } from "../caughtErrors.fixtures.js";
import { ErrorBoundary } from "./ErrorBoundary";

afterEach(cleanup);

/** React reports a caught error on console.error: each test expects that report and no other call. */
const { caught } = holdCaughtErrorReports();

/** Throws while drawing, as a section does when a figure is not the shape it reads. */
function Thrower({ thrown }: { thrown: unknown }): never {
	throw thrown;
}

/** Throws while drawing when told to: a section whose figures were bad in one answer and fine in the next. */
function Maybe({ thrown }: { thrown: boolean }) {
	if (thrown) throw new Error("bad figure");
	return <p>drawn</p>;
}

const mounted = vi.fn();
/** Says when it mounts, so a test can tell a remount from a redraw. */
function Probe() {
	useEffect(() => {
		mounted();
	}, []);
	return <p>steady</p>;
}

const MESSAGE = "This section could not be drawn.";
const REST = "The rest of the page is unaffected.";

describe("ErrorBoundary", () => {
	it("replaces a child that throws while drawing with a message holding the error's text, and the rest of the page's notice", () => {
		render(
			<ErrorBoundary title="Skills" id="skills" resetKey={1}>
				<Thrower thrown={new Error("skills.bySkill is not iterable")} />
			</ErrorBoundary>,
		);
		const card = screen.getByRole("region", { name: "Skills" });
		expect(within(card).getByText(MESSAGE)).toBeTruthy();
		expect(
			within(card).getByText("skills.bySkill is not iterable"),
		).toBeTruthy();
		expect(within(card).getByText(REST)).toBeTruthy();
		// React's own report of the caught error: expected, not silenced away.
		expect(caught).toHaveLength(1);
	});

	it("announces the message as an alert", () => {
		render(
			<ErrorBoundary title="Skills" id="skills" resetKey={1}>
				<Thrower thrown={new Error("boom")} />
			</ErrorBoundary>,
		);
		const alert = screen.getByRole("alert");
		expect(alert.textContent).toContain(MESSAGE);
		expect(alert.textContent).toContain("boom");
		expect(alert.textContent).toContain(REST);
	});

	it("keeps the section's title as its heading and its id as the card's anchor", () => {
		render(
			<ErrorBoundary title="Skills" id="skills" resetKey={1}>
				<Thrower thrown={new Error("boom")} />
			</ErrorBoundary>,
		);
		expect(screen.getByRole("heading", { name: "Skills" })).toBeTruthy();
		const card = screen.getByRole("region", { name: "Skills" });
		expect(card.id).toBe("skills");
		expect(document.getElementById("skills")).toBe(card);
	});

	it("gives the card no id when it was given none", () => {
		render(
			<ErrorBoundary title="Usage" resetKey={1}>
				<Thrower thrown={new Error("boom")} />
			</ErrorBoundary>,
		);
		expect(screen.getByRole("region", { name: "Usage" }).id).toBe("");
	});

	it("says a thrown value that is not an Error as text", () => {
		render(
			<ErrorBoundary title="Skills" id="skills" resetKey={1}>
				<Thrower thrown="plain words" />
			</ErrorBoundary>,
		);
		expect(screen.getByText("plain words")).toBeTruthy();
	});

	it("says a thrown null as text, not as nothing", () => {
		render(
			<ErrorBoundary title="Skills" id="skills" resetKey={1}>
				<Thrower thrown={null} />
			</ErrorBoundary>,
		);
		expect(screen.getByRole("alert").textContent).toContain("null");
	});

	it("leaves what sits outside it drawn", () => {
		render(
			<>
				<p>before</p>
				<ErrorBoundary title="Skills" id="skills" resetKey={1}>
					<Thrower thrown={new Error("boom")} />
				</ErrorBoundary>
				<p>after</p>
			</>,
		);
		expect(screen.getByText("before")).toBeTruthy();
		expect(screen.getByText("after")).toBeTruthy();
	});

	it("catches a throw from a child drawn by a function, which is how a section's own figures are read inside it", () => {
		render(
			<ErrorBoundary title="Skills" id="skills" resetKey={1}>
				{() => {
					throw new Error("read inside");
				}}
			</ErrorBoundary>,
		);
		expect(screen.getByText("read inside")).toBeTruthy();
	});

	it("draws a child drawn by a function that does not throw", () => {
		render(
			<ErrorBoundary title="Skills" id="skills" resetKey={1}>
				{() => <p>drawn by a function</p>}
			</ErrorBoundary>,
		);
		expect(screen.getByText("drawn by a function")).toBeTruthy();
		expect(screen.queryByRole("alert")).toBeNull();
		expect(caught).toHaveLength(0);
	});

	describe("on a new answer", () => {
		it("tries again under a new reset key, and the child draws when it no longer throws", () => {
			const view = render(
				<ErrorBoundary title="Skills" id="skills" resetKey="first">
					<Maybe thrown />
				</ErrorBoundary>,
			);
			expect(screen.getByRole("alert")).toBeTruthy();
			view.rerender(
				<ErrorBoundary title="Skills" id="skills" resetKey="second">
					<Maybe thrown={false} />
				</ErrorBoundary>,
			);
			expect(screen.getByText("drawn")).toBeTruthy();
			expect(screen.queryByRole("alert")).toBeNull();
		});

		it("stays on the message under the same reset key, even when the child would now draw", () => {
			const view = render(
				<ErrorBoundary title="Skills" id="skills" resetKey="same">
					<Maybe thrown />
				</ErrorBoundary>,
			);
			view.rerender(
				<ErrorBoundary title="Skills" id="skills" resetKey="same">
					<Maybe thrown={false} />
				</ErrorBoundary>,
			);
			expect(screen.getByRole("alert")).toBeTruthy();
			expect(screen.queryByText("drawn")).toBeNull();
		});

		it("shows the message again when the retry throws too", () => {
			const view = render(
				<ErrorBoundary title="Skills" id="skills" resetKey="first">
					<Maybe thrown />
				</ErrorBoundary>,
			);
			view.rerender(
				<ErrorBoundary title="Skills" id="skills" resetKey="second">
					<Maybe thrown />
				</ErrorBoundary>,
			);
			expect(screen.getByRole("alert").textContent).toContain("bad figure");
		});

		it("draws a child that does not throw as it is, and does not remount it when the key changes", () => {
			mounted.mockClear();
			const view = render(
				<ErrorBoundary title="Skills" id="skills" resetKey="first">
					<Probe />
				</ErrorBoundary>,
			);
			const before = screen.getByText("steady");
			view.rerender(
				<ErrorBoundary title="Skills" id="skills" resetKey="second">
					<Probe />
				</ErrorBoundary>,
			);
			expect(screen.getByText("steady")).toBe(before);
			expect(mounted).toHaveBeenCalledTimes(1);
			expect(screen.queryByRole("alert")).toBeNull();
			expect(caught).toHaveLength(0);
		});

		it("does not remount a child drawn by a function when the key changes, which is how the page's sections are drawn", () => {
			mounted.mockClear();
			const view = render(
				<ErrorBoundary title="Skills" id="skills" resetKey="first">
					{() => <Probe />}
				</ErrorBoundary>,
			);
			const before = screen.getByText("steady");
			view.rerender(
				<ErrorBoundary title="Skills" id="skills" resetKey="second">
					{() => <Probe />}
				</ErrorBoundary>,
			);
			expect(screen.getByText("steady")).toBe(before);
			expect(mounted).toHaveBeenCalledTimes(1);
			expect(screen.queryByRole("alert")).toBeNull();
			expect(caught).toHaveLength(0);
		});
	});

	it("has no axe violation with the message on show", async () => {
		const view = render(
			<ErrorBoundary title="Skills" id="skills" resetKey={1}>
				<Thrower thrown={new Error("boom")} />
			</ErrorBoundary>,
		);
		await expectNoAxeViolations(view.container);
	});
});
