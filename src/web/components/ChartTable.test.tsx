// @vitest-environment jsdom
// The disclosure builds and draws its table only while it is open (myusage-gow.29), and shows
// what the builder gave. Opened the way a reader opens it: pressing the summary.
import {
	cleanup,
	fireEvent,
	render,
	screen,
	waitFor,
	within,
} from "@testing-library/react";
import { afterEach, describe, expect, it } from "vitest";
import type { TextTable } from "../lib/chartSummary";
import { ChartTable } from "./ChartTable";

afterEach(cleanup);

const TABLE: TextTable = {
	head: ["Day", "alpha", "Total"],
	rows: [
		["2026-09-01", "$1.00", "$1.00"],
		["2026-09-02", "$2.00", "$2.00"],
	],
};

/** A builder that counts how often it is asked. */
function counting(table: TextTable) {
	const asked = { times: 0 };
	return {
		asked,
		build: () => {
			asked.times += 1;
			return table;
		},
	};
}

describe("ChartTable", () => {
	it("is a closed disclosure named by its title, with nothing built or drawn", () => {
		const { asked, build } = counting(TABLE);
		const { container } = render(
			<ChartTable title="Daily data table" table={build} />,
		);
		const details = container.querySelector("details") as HTMLDetailsElement;
		expect(details.open).toBe(false);
		expect(within(details).getByText("Daily data table").tagName).toBe(
			"SUMMARY",
		);
		expect(container.querySelector("table")).toBeNull();
		expect(asked.times).toBe(0);
	});

	it("builds and draws the table when it is opened: a header row, and each row named by its first cell", async () => {
		const { asked, build } = counting(TABLE);
		const { container } = render(
			<ChartTable title="Daily data table" table={build} />,
		);
		fireEvent.click(screen.getByText("Daily data table"));
		await waitFor(() =>
			expect(container.querySelector("table")).not.toBeNull(),
		);
		expect(asked.times).toBeGreaterThan(0);
		expect(
			within(container)
				.getAllByRole("columnheader")
				.map((head) => head.textContent),
		).toEqual(["Day", "alpha", "Total"]);
		expect(
			within(container)
				.getAllByRole("rowheader")
				.map((head) => head.textContent),
		).toEqual(["2026-09-01", "2026-09-02"]);
		expect(
			within(container)
				.getAllByRole("cell")
				.map((cell) => cell.textContent),
		).toEqual(["$1.00", "$1.00", "$2.00", "$2.00"]);
	});

	it("puts the table away again when it is closed", async () => {
		const { build } = counting(TABLE);
		const { container } = render(
			<ChartTable title="Daily data table" table={build} />,
		);
		const summary = screen.getByText("Daily data table");
		fireEvent.click(summary);
		await waitFor(() =>
			expect(container.querySelector("table")).not.toBeNull(),
		);
		fireEvent.click(summary);
		await waitFor(() => expect(container.querySelector("table")).toBeNull());
	});
});
