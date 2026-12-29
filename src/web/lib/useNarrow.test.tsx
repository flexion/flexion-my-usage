// @vitest-environment jsdom
import { cleanup, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it } from "vitest";
import {
	DESKTOP,
	PHONE,
	restoreScreenWidthAfterEach,
	setScreenWidth,
} from "../screenWidth.fixtures.js";
import { useNarrow } from "./useNarrow";

afterEach(cleanup);
restoreScreenWidthAfterEach();

function Reading() {
	return <p>{useNarrow() ? "narrow" : "wide"}</p>;
}

describe("useNarrow", () => {
	it("reads a phone's width as narrow and a desktop's as wide, on the first render", () => {
		setScreenWidth(PHONE);
		render(<Reading />);
		expect(screen.getByText("narrow")).toBeTruthy();
		cleanup();
		setScreenWidth(DESKTOP);
		render(<Reading />);
		expect(screen.getByText("wide")).toBeTruthy();
	});

	it("follows the window as it is resized, both ways", () => {
		setScreenWidth(DESKTOP);
		render(<Reading />);
		setScreenWidth(PHONE);
		expect(screen.getByText("narrow")).toBeTruthy();
		setScreenWidth(DESKTOP);
		expect(screen.getByText("wide")).toBeTruthy();
	});
});
