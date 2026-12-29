import { existsSync } from "node:fs";

const ASAR_NAME = "app.asar";
const UNPACKED_NAME = "app.asar.unpacked";

function isSeparator(char: string | undefined, win: boolean): boolean {
	if (char === "/") return true;
	return win && char === "\\";
}

export function toUnpackedPath(p: string): string {
	if (!p) return p;
	const win = process.platform === "win32";
	const hay = win ? p.toLowerCase() : p;
	let from = 0;
	for (;;) {
		const i = hay.indexOf(ASAR_NAME, from);
		if (i < 0) return p;
		const prev = i === 0 ? undefined : p[i - 1];
		const next = i + ASAR_NAME.length >= p.length ? undefined : p[i + ASAR_NAME.length];
		if ((prev === undefined || isSeparator(prev, win)) && (next === undefined || isSeparator(next, win))) {
			const mapped = p.slice(0, i) + UNPACKED_NAME + p.slice(i + ASAR_NAME.length);
			return existsSync(mapped) ? mapped : p;
		}
		from = i + ASAR_NAME.length;
	}
}
