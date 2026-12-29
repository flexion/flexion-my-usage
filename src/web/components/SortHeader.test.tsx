// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { expectNoAxeViolations } from "../a11y.fixtures.js";
import { SortHeader } from "./SortHeader";

afterEach(cleanup);

const renderHeader = (
	props: Partial<Parameters<typeof SortHeader>[0]> = {},
) => {
	const onSort = vi.fn();
	const view = render(
		<table>
			<thead>
				<tr>
					<SortHeader
						title="Tokens"
						direction={null}
						onSort={onSort}
						{...props}
					/>
				</tr>
			</thead>
			<tbody>
				<tr>
					<td>1</td>
				</tr>
			</tbody>
		</table>,
	);
	return { ...view, onSort };
};

const header = () => screen.getByRole("columnheader");
const button = () => screen.getByRole("button");

describe("SortHeader", () => {
	it("is a column header holding one button that says the title", () => {
		renderHeader();
		expect(header().tagName).toBe("TH");
		expect(button().textContent).toBe("Tokens");
		expect(button().getAttribute("type")).toBe("button");
		expect(header().querySelectorAll("button")).toHaveLength(1);
	});

	it("starts with its accessible name equal to its visible text", () => {
		renderHeader({ title: "Notional cost" });
		expect(
			screen.getByRole("button", { name: "Notional cost" }).textContent,
		).toBe("Notional cost");
	});

	it("carries no aria-sort and no arrow while the table is not sorted by it", () => {
		renderHeader({ direction: null });
		expect(header().getAttribute("aria-sort")).toBeNull();
		expect(button().textContent).toBe("Tokens");
	});

	it("says ascending with an up arrow when sorted A to Z or smallest first", () => {
		renderHeader({ direction: "asc" });
		expect(header().getAttribute("aria-sort")).toBe("ascending");
		expect(button().textContent).toBe("Tokens ▲");
	});

	it("says descending with a down arrow when sorted largest first", () => {
		renderHeader({ direction: "desc" });
		expect(header().getAttribute("aria-sort")).toBe("descending");
		expect(button().textContent).toBe("Tokens ▼");
	});

	it("hides the arrow from assistive technology, so the name starts with the title and is only that", () => {
		renderHeader({ direction: "desc" });
		const arrow = button().querySelector("[aria-hidden='true']");
		expect(arrow?.textContent).toBe(" ▼");
		expect(screen.getByRole("button", { name: "Tokens" })).toBe(button());
	});

	it("calls onSort once per press, and not on render", () => {
		const { onSort } = renderHeader();
		expect(onSort).not.toHaveBeenCalled();
		fireEvent.click(button());
		expect(onSort).toHaveBeenCalledTimes(1);
		fireEvent.click(button());
		expect(onSort).toHaveBeenCalledTimes(2);
	});

	it("lines a text column to the left and a figure column to the right", () => {
		const left = renderHeader({ title: "Project", left: true });
		expect(header().style.textAlign).toBe("left");
		left.unmount();
		renderHeader();
		expect(header().style.textAlign).toBe("right");
	});

	it("keeps the same button, so focus stays on it, when the direction changes", () => {
		const { rerender, onSort } = renderHeader();
		const before = button();
		before.focus();
		for (const direction of ["desc", "asc", null] as const) {
			rerender(
				<table>
					<thead>
						<tr>
							<SortHeader
								title="Tokens"
								direction={direction}
								onSort={onSort}
							/>
						</tr>
					</thead>
				</table>,
			);
			expect(button()).toBe(before);
			expect(document.activeElement).toBe(before);
		}
	});

	it("has no axe violation sorted either way, or not at all", async () => {
		for (const direction of [null, "asc", "desc"] as const) {
			const view = renderHeader({ direction });
			await expectNoAxeViolations(view.container);
			view.unmount();
		}
	});
});
