import { existsSync } from "node:fs";
import { dirname, isAbsolute, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { toUnpackedPath } from "../asar-paths.js";

let cached: { path?: string } | undefined;

export function resolveFfmpeg(env: NodeJS.ProcessEnv = process.env): string | undefined {
	if (cached) return cached.path;
	cached = {};
	const override = env.PI_DESKTOP_FFMPEG;
	if (override) {
		cached.path = isAbsolute(override) && existsSync(override) ? override : undefined;
		return cached.path;
	}
	const name = process.platform === "win32" ? "ffmpeg.exe" : "ffmpeg";
	const key = `${process.platform}-${process.arch}`;
	const dir = dirname(fileURLToPath(import.meta.url));
	for (const root of [resolve(dir, "../../bin/ffmpeg"), resolve(dir, "../../../bin/ffmpeg")]) {
		const path = join(root, key, name);
		if (existsSync(path)) {

			cached.path = toUnpackedPath(path);
			return cached.path;
		}
	}
	cached.path = undefined;
	return undefined;
}

export function resetFfmpegCache() {
	cached = undefined;
}
