// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { expectNoAxeViolations } from "../a11y.fixtures.js";
import {
	DESKTOP,
	PHONE,
	restoreScreenWidthAfterEach,
	setScreenWidth,
} from "../screenWidth.fixtures.js";
import { Drawer } from "./Drawer";

// What the page already had on its right edge before any drawer: the drawer must hand it back.
const PAGE_PADDING = "3px";
const WIDE_DRAWER = "min(26rem, 60vw)";

beforeEach(() => {
	document.body.style.paddingRight = PAGE_PADDING;
});
afterEach(cleanup);
restoreScreenWidthAfterEach();
afterEach(() => {
	document.body.style.paddingRight = "";
});

const open = (onClose = () => {}) =>
	render(
		<Drawer ariaLabel="Test drawer" heading="Test" onClose={onClose}>
			<p>Body</p>
		</Drawer>,
	);

const dialog = () => screen.getByRole("dialog", { name: "Test drawer" });
const padding = () => document.body.style.paddingRight;

describe("Drawer on a wide screen", () => {
	it("is min(26rem, 60vw) wide and pads the page by that much, then puts the page's padding back on close", () => {
		setScreenWidth(DESKTOP);
		const view = open();
		expect(dialog().style.width).toBe(WIDE_DRAWER);
		expect(padding()).toBe(WIDE_DRAWER);
		view.unmount();
		expect(padding()).toBe(PAGE_PADDING);
	});

	it("is still the same drawer at exactly 700 px", () => {
		setScreenWidth(700);
		open();
		expect(dialog().style.width).toBe(WIDE_DRAWER);
		expect(padding()).toBe(WIDE_DRAWER);
	});
});

describe("Drawer on a narrow screen", () => {
	it("is the screen's width and leaves the page's padding as it was, through close", () => {
		setScreenWidth(PHONE);
		const view = open();
		expect(dialog().style.width).toBe("100vw");
		expect(padding()).toBe(PAGE_PADDING);
		view.unmount();
		expect(padding()).toBe(PAGE_PADDING);
	});

	it("is full width at 699 px", () => {
		setScreenWidth(699);
		open();
		expect(dialog().style.width).toBe("100vw");
		expect(padding()).toBe(PAGE_PADDING);
	});

	it("still closes on Escape and on Close, and gives focus back to what opened it", () => {
		setScreenWidth(PHONE);
		const onClose = vi.fn();
		const opener = document.createElement("button");
		document.body.append(opener);
		opener.focus();
		const view = open(onClose);
		const close = screen.getByRole("button", { name: "Close" });
		expect(document.activeElement).toBe(close);
		fireEvent.keyDown(document, { key: "Escape" });
		expect(onClose).toHaveBeenCalledTimes(1);
		fireEvent.click(close);
		expect(onClose).toHaveBeenCalledTimes(2);
		view.unmount();
		expect(document.activeElement).toBe(opener);
		opener.remove();
	});

	it("has no axe violation open at full width", async () => {
		setScreenWidth(PHONE);
		open();
		await expectNoAxeViolations(document.body);
	}, 20_000);

	it("a drawer opened over another still leaves the page's padding as it was, once the screen has narrowed and both are gone", () => {
		// Wide, so the first drawer reserves padding; the second must not take that reservation
		// for the page's own, or narrowing and closing would leave it behind.
		setScreenWidth(DESKTOP);
		const first = vi.fn();
		const view = render(
			<Drawer ariaLabel="First" heading="First" onClose={first}>
				<p>One</p>
			</Drawer>,
		);
		expect(padding()).toBe(WIDE_DRAWER);
		const second = render(
			<Drawer ariaLabel="Second" heading="Second" onClose={() => {}}>
				<p>Two</p>
			</Drawer>,
		);
		expect(first).toHaveBeenCalledTimes(1);
		expect(padding()).toBe(WIDE_DRAWER);
		setScreenWidth(PHONE);
		expect(padding()).toBe(PAGE_PADDING);
		view.unmount();
		expect(padding()).toBe(PAGE_PADDING);
		second.unmount();
		expect(padding()).toBe(PAGE_PADDING);
	});
});

describe("Drawer while the screen is resized", () => {
	it("goes full width and hands the padding back when a wide screen narrows", () => {
		setScreenWidth(DESKTOP);
		open();
		expect(padding()).toBe(WIDE_DRAWER);
		setScreenWidth(PHONE);
		expect(dialog().style.width).toBe("100vw");
		expect(padding()).toBe(PAGE_PADDING);
	});

	it("takes its width and the page's padding back when a narrow screen widens", () => {
		setScreenWidth(PHONE);
		open();
		setScreenWidth(DESKTOP);
		expect(dialog().style.width).toBe(WIDE_DRAWER);
		expect(padding()).toBe(WIDE_DRAWER);
	});

	it("puts the page's own padding back on close after a wide screen narrowed, and after a narrow one widened", () => {
		setScreenWidth(DESKTOP);
		const wideThenNarrow = open();
		setScreenWidth(PHONE);
		wideThenNarrow.unmount();
		expect(padding()).toBe(PAGE_PADDING);
		const narrowThenWide = open();
		setScreenWidth(DESKTOP);
		expect(padding()).toBe(WIDE_DRAWER);
		narrowThenWide.unmount();
		expect(padding()).toBe(PAGE_PADDING);
	});
});

describe("Drawer actions", () => {
	it("sit before Close in one row that wraps", () => {
		render(
			<Drawer
				ariaLabel="Test drawer"
				heading="Test"
				onClose={() => {}}
				actions={<button type="button">Step</button>}
			>
				<p>Body</p>
			</Drawer>,
		);
		const step = screen.getByRole("button", { name: "Step" });
		const close = screen.getByRole("button", { name: "Close" });
		expect(step.parentElement).toBe(close.parentElement);
		expect(step.parentElement?.style.flexWrap).toBe("wrap");
		expect(
			step.compareDocumentPosition(close) & Node.DOCUMENT_POSITION_FOLLOWING,
		).toBeTruthy();
	});
});
