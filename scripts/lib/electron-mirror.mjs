export const DEFAULT_ELECTRON_MIRROR = "https://npmmirror.com/mirrors/electron/";
export const DEFAULT_ELECTRON_BUILDER_BINARIES_MIRROR = "https://npmmirror.com/mirrors/electron-builder-binaries/";

export function withElectronMirror(env = process.env) {
	const merged = { ...env };
	if (!merged.ELECTRON_MIRROR?.trim()) merged.ELECTRON_MIRROR = DEFAULT_ELECTRON_MIRROR;
	if (!merged.ELECTRON_BUILDER_BINARIES_MIRROR?.trim()) {
		merged.ELECTRON_BUILDER_BINARIES_MIRROR = DEFAULT_ELECTRON_BUILDER_BINARIES_MIRROR;
	}
	return merged;
}
