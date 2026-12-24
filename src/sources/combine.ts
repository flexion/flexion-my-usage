import type {
	NormalizedUsageRow,
	SourceHandle,
	SourceReadOptions,
	UsageSource,
} from "./types.js";

/**
 * Several usage sources behind one `discover()` / `read()` pair, the shape `runCli` takes. A
 * handle is read by the source that named it (`handle.source`).
 */
export function combineSources(sources: readonly UsageSource[]): {
	discover(): Promise<SourceHandle[]>;
	read(
		handle: SourceHandle,
		options?: SourceReadOptions,
	): Promise<NormalizedUsageRow[]>;
} {
	const byName = new Map(sources.map((source) => [source.name, source]));
	return {
		async discover() {
			const found = await Promise.all(
				sources.map((source) => source.discover()),
			);
			return found.flat();
		},
		async read(handle, options) {
			const source = byName.get(handle.source);
			if (!source) {
				throw new Error(`no usage source named "${handle.source}"`);
			}
			return source.read(handle, options);
		},
	};
}
