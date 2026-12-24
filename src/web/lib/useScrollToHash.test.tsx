// @vitest-environment jsdom
import { cleanup, render } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { useScrollToHash } from "./useScrollToHash";

// jsdom has no layout, so it leaves scrollIntoView undefined. A recording stand-in on the
// prototype lets the test see which element the page was asked to bring into view.
const scrolled: string[] = [];
const original = Element.prototype.scrollIntoView;

beforeEach(() => {
	scrolled.length = 0;
	Element.prototype.scrollIntoView = function (this: Element) {
		scrolled.push(this.id);
	};
	window.history.replaceState(null, "", "/");
});
afterEach(() => {
	cleanup();
	Element.prototype.scrollIntoView = original;
});

function Page({ ready, ids }: { ready: boolean; ids: string[] }) {
	useScrollToHash(ready);
	return (
		<>
			{ids.map((id) => (
				<section key={id} id={id} />
			))}
		</>
	);
}

const at = (hash: string) =>
	window.history.replaceState(null, "", `/${hash}`);

describe("useScrollToHash", () => {
	it("brings the section named by the hash into view once the page is ready", () => {
		at("#efficiency");
		const { rerender } = render(<Page ready={false} ids={[]} />);
		expect(scrolled).toEqual([]);
		rerender(<Page ready ids={["overview", "efficiency"]} />);
		expect(scrolled).toEqual(["efficiency"]);
	});

	it("does nothing while the page is not ready", () => {
		at("#efficiency");
		render(<Page ready={false} ids={["efficiency"]} />);
		expect(scrolled).toEqual([]);
	});

	it("does only that once: a later re-ready does not pull the reader back", () => {
		at("#efficiency");
		const ids = ["efficiency"];
		const { rerender } = render(<Page ready ids={ids} />);
		rerender(<Page ready={false} ids={ids} />);
		rerender(<Page ready ids={ids} />);
		expect(scrolled).toEqual(["efficiency"]);
	});

	it("does nothing without a hash", () => {
		render(<Page ready ids={["efficiency"]} />);
		expect(scrolled).toEqual([]);
	});

	it("does nothing when no element has that id", () => {
		at("#nowhere");
		render(<Page ready ids={["efficiency"]} />);
		expect(scrolled).toEqual([]);
	});

	it("reads a percent-encoded id", () => {
		at("#by%20model");
		render(<Page ready ids={["by model"]} />);
		expect(scrolled).toEqual(["by model"]);
	});

	it("ignores a hash that is not valid percent-encoding", () => {
		at("#%E0%A4%A");
		render(<Page ready ids={["efficiency"]} />);
		expect(scrolled).toEqual([]);
	});
});
