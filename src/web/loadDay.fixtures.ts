// The day drawer's list for a page test that is not about it: it never answers, so it moves no
// state after the test is done (the drawer's list has its own tests, in views/DayDetail.test.tsx).
import { vi } from "vitest";
import type { DayResponses } from "../usage-day";

export const neverLoadDay = vi.fn(() => new Promise<DayResponses>(() => {}));
