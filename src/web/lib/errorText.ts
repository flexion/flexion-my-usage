/** An Error's own message, or anything else as text. */
export function errorText(error: unknown): string {
	return error instanceof Error ? error.message : String(error);
}
