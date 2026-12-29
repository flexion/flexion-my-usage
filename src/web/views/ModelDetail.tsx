// The model drawer (myusage-gow.39): one model's, or a family's, daily trend over the window.
import type { RefObject } from "react";
import type { DayBucket } from "../../usage-payload";
import type { ModelRow } from "../lib/modelStacks";

export function ModelDetail(_props: {
	/** The row's visible label: the model's label, or the family's name. */
	title: string;
	/** The model's row, or a family's version rows. */
	rows: ModelRow[];
	/** Every day of the window. */
	days: DayBucket[];
	labelFor: (key: string) => string;
	onClose: () => void;
	fallbackFocus?: RefObject<HTMLElement | null>;
}) {
	return null;
}
