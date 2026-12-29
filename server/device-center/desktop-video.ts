import { spawnChild, type SpawnedChild } from "../spawn-child.js";
import { resolveFfmpeg } from "./ffmpeg-path.js";
import type { DesktopProfile } from "./desktop-quality.js";

export type VideoFrame = { data: Uint8Array; key: boolean; codec?: string; reset?: boolean; timestampMs?: number };

export function h264Codec(bytes: Uint8Array): string | undefined {
	for (let i = 0; i + 6 < bytes.length; i++)
		if (bytes[i] === 0 && bytes[i + 1] === 0 && bytes[i + 2] === 1 && (bytes[i + 3] & 31) === 7)
			return "avc1." + Buffer.from(bytes.subarray(i + 4, i + 7)).toString("hex");
}

export function createH264Splitter(emit: (frame: VideoFrame) => void) {
	let buffer: Buffer = Buffer.alloc(0);
	let pending: Buffer[] = [];
	let current: Buffer[] | undefined;
	let key = false;
	const finish = () => {
		if (!current?.length) return;
		emit({ data: Buffer.concat(current), key });
		current = undefined;
		key = false;
	};
	return (chunk: Buffer) => {
		if (
			buffer.length +
				chunk.length +
				pending.reduce((n, b) => n + b.length, 0) +
				(current?.reduce((n, b) => n + b.length, 0) ?? 0) >
			16 * 1024 * 1024
		)
			throw new Error("Video access unit exceeds limit");
		buffer = buffer.length ? Buffer.concat([buffer as Uint8Array, chunk as Uint8Array]) : chunk;
		let offset = 0;
		for (;;) {
			const at = buffer.indexOf(Buffer.from([0, 0, 1]), offset);
			if (at < 0) break;
			const header = at + 3;
			if (header >= buffer.length) break;
			const type = buffer[header] & 0x1f;

			if (type === 9 && current?.length) finish();
			const next = buffer.indexOf(Buffer.from([0, 0, 1]), header + 1);
			if (next < 0) break;

			let end = next;
			while (end > header + 1 && buffer[end - 1] === 0) end--;
			const nal = buffer.subarray(at, end);
			if (type === 1 || type === 5) {
				const pictureStart = header + 1 < buffer.length && (buffer[header + 1] & 0x80) !== 0;
				if (pictureStart || !current) {
					finish();
					current = pending;
					pending = [];
				}
				current.push(nal);
				if (type === 5) key = true;
			} else {

				if (current?.length) finish();
				pending.push(nal);
			}
			offset = next;
		}
		buffer = offset ? buffer.subarray(offset) : buffer;
	};
}

type VideoOptions = {
	display?: string;
	profile: DesktopProfile;
	onFrame: (frame: VideoFrame) => void;
	onError: (message: string) => void;
	onClose: () => void;
};

export type VideoDesktopHandle = {
	configure(profile: DesktopProfile): void;
	input(): void;
	close(): void;
};

function outputIndex(display?: string) {
	const match = display?.match(/DISPLAY\s*(\d+)/i);
	const index = match ? Number(match[1]) - 1 : 0;
	return Number.isInteger(index) && index >= 0 && index < 16 ? index : 0;
}

export function videoBitrate(profile: DesktopProfile): number {

	const baseKbps = Math.max(1500, 9000 * (profile.maxEdge / 1920) ** 2);
	const detail = profile.quality <= 70 ? (profile.quality / 70) ** 2 : 1 + (profile.quality - 70) / 25;
	const fpsFactor = Math.sqrt(Math.max(15, profile.fps) / 60);
	return 1000 * Math.round(Math.min(50_000, Math.max(600, baseKbps * detail * fpsFactor)));
}

function args(profile: DesktopProfile, display?: string) {
	const fps = Math.max(5, Math.min(240, Math.round(profile.fps)));
	const bitrate = videoBitrate(profile);
	return [
		"-hide_banner",
		"-loglevel",
		"error",
		"-nostdin",
		"-fflags",
		"nobuffer",
		"-flags",
		"low_delay",
		"-f",
		"lavfi",
		"-i",
		`ddagrab=output_idx=${outputIndex(display)}:framerate=${fps}:draw_mouse=0`,
		"-an",
		"-c:v",
		"h264_nvenc",
		"-preset",
		"p1",
		"-tune",
		"ll",
		"-rc",
		"cbr",
		"-b:v",
		String(bitrate),
		"-maxrate",
		String(bitrate),
		"-bufsize",
		String(Math.round(bitrate / 10)),
		"-g",
		String(fps),
		"-bf",
		"0",
		"-flush_packets",
		"1",
		"-f",
		"h264",
		"pipe:1",
	];
}

let probe: { ok: boolean; checkedAt: number } | undefined;

export function videoDesktopAvailable(): boolean {
	if (process.platform !== "win32") return false;
	const binary = resolveFfmpeg();
	if (!binary) return false;
	if (probe && Date.now() - probe.checkedAt < 60_000) return probe.ok;
	probe = { ok: false, checkedAt: Date.now() };
	try {
		const { child } = spawnChild({
			cmd: binary,
			args: [
				"-hide_banner",
				"-loglevel",
				"error",
				"-f",
				"lavfi",
				"-i",
				"color=size=64x64:rate=5:duration=0.2",
				"-c:v",
				"h264_nvenc",
				"-f",
				"null",
				"-",
			],
			stdio: "ignore",
		});
		child.on("error", () => {});
		child.on("exit", (code) => {
			probe = { ok: code === 0, checkedAt: Date.now() };
		});

		probe.ok = true;
	} catch {
		probe.ok = false;
	}
	return probe.ok;
}

export function startVideoDesktop(options: VideoOptions): VideoDesktopHandle | undefined {
	const binary = resolveFfmpeg();
	if (!binary) return undefined;
	let current: SpawnedChild | undefined;
	let closing = false;
	let finished = false;
	let stderr = "";
	let profile = options.profile;
	const splitter = createH264Splitter((frame) => {
		if (!closing) options.onFrame(frame);
	});
	function finish() {
		if (finished) return;
		finished = true;
		closing = true;
		options.onClose();
	}
	function close() {
		if (closing) return;
		closing = true;
		if (!current) return finish();

		void current.stop({ graceMs: 1500 });
	}
	function fail(message: string) {
		if (closing || finished) return;
		try {
			options.onError(message);
		} finally {
			close();
		}
	}
	function launch() {
		closing = false;
		const spawned = spawnChild({
			cmd: binary!,
			args: args(profile, options.display),
			stdio: ["ignore", "pipe", "pipe"],
		});
		current = spawned;
		const child = spawned.child;
		child.stdout?.on("data", (chunk: Buffer) => {
			if (current !== spawned || closing) return;
			try {
				splitter(chunk);
			} catch {
				fail("Desktop video stream produced an unreadable H.264 frame.");
			}
		});
		child.stdout?.on("error", () => fail("Desktop video stream failed."));
		child.stderr?.on("data", (chunk: Buffer) => {
			stderr = (stderr + chunk.toString("utf8")).slice(-4096);
		});
		child.on("error", (error) => fail(`Desktop video encoder failed: ${error.message}`));
		child.on("close", (code, signal) => {
			if (current !== spawned) return;
			fail(stderr.trim() || `Desktop video encoder exited (${signal || code || "EOF"}).`);
		});
	}
	launch();
	return {
		configure(next: DesktopProfile) {
			const key = JSON.stringify(next);
			if (key === JSON.stringify(profile) || closing) return;
			profile = next;

			const previous = current;
			current = undefined;
			void previous?.stop({ graceMs: 1500 });
			launch();
		},
		input() {},
		close,
	};
}
