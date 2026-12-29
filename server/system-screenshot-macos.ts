import { mkdtemp, readFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { runProcess } from "./run-process.js";

export const MAC_SCREENCAPTURE = "/usr/sbin/screencapture";
export const MAC_OSASCRIPT = "/usr/bin/osascript";

const MAX_IMAGE_BYTES = 64 * 1024 * 1024;
const CAPTURE_TIMEOUT_MS = 150_000;
const SCRIPT_TIMEOUT_MS = 10_000;
const HIDE_SETTLE_MS = 400;
const PNG_SIGNATURE = Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]);

export function macScreenshotArgs(file: string): string[] {
	return ["-i", "-x", "-t", "png", file];
}

export const MAC_FRONT_APP_SCRIPT = `on run argv
	tell application "System Events"
		set frontProcess to first application process whose frontmost is true
		set processName to name of frontProcess
		set processId to unix id of frontProcess
		set windowTitle to ""
		try
			set windowTitle to name of front window of frontProcess
		end try
	end tell
	return processName & "\\n" & processId & "\\n" & windowTitle
end run`;

export const MAC_PS = "/bin/ps";

export async function ancestorPids(signal: AbortSignal): Promise<Set<number>> {
	const result = await runCommand(MAC_PS, ["-A", "-o", "pid=,ppid="], SCRIPT_TIMEOUT_MS, signal).catch(() => null);
	const parents = new Map<number, number>();
	for (const line of (result?.stdout ?? "").split("\n")) {
		const [pid, ppid] = line.trim().split(/\s+/).map(Number);
		if (Number.isInteger(pid) && Number.isInteger(ppid)) parents.set(pid, ppid);
	}
	const chain = new Set<number>();
	let current = process.pid;
	for (let depth = 0; depth < 64; depth++) {
		chain.add(current);
		const parent = parents.get(current);
		if (!parent || parent <= 1 || chain.has(parent)) break;
		current = parent;
	}
	return chain;
}

export function macVisibilityScript(visible: boolean): string {
	const action = visible
		? "\t\tset visible of targetProcess to true\n\t\tset frontmost of targetProcess to true"
		: "\t\tset visible of targetProcess to false";
	return `on run argv
	tell application "System Events"
		set targetProcess to application process (item 1 of argv)
${action}
	end tell
end run`;
}

type RunResult = { code: number | null; stdout: string; stderr: string; timedOut: boolean; aborted: boolean };

async function runCommand(command: string, args: string[], timeoutMs: number, signal: AbortSignal): Promise<RunResult> {
	if (signal.aborted) return { code: null, stdout: "", stderr: "", timedOut: false, aborted: true };
	const result = await runProcess({ cmd: command, args, timeoutMs, signal });
	if (result.spawnError) throw new Error(result.spawnError);
	return {
		code: result.code,
		stdout: result.stdout,
		stderr: result.stderr,
		timedOut: result.timedOut,
		aborted: result.aborted,
	};
}

const delay = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms));

async function hideFrontmostApp(token: string, signal: AbortSignal): Promise<string | null> {
	const probe = await runCommand(MAC_OSASCRIPT, ["-e", MAC_FRONT_APP_SCRIPT], SCRIPT_TIMEOUT_MS, signal).catch(
		() => null,
	);

	if (!probe || probe.code !== 0) return null;
	const [appName = "", pidLine = "", ...titleLines] = probe.stdout.trim().split("\n");
	if (!appName.trim()) return null;
	const titled = titleLines.join("\n").includes(token);
	if (!titled) {
		const frontPid = Number(pidLine.trim());
		const hosted = Number.isInteger(frontPid) && frontPid > 0 && (await ancestorPids(signal)).has(frontPid);
		if (!hosted) throw new Error("window-not-focused");
	}
	const hide = await runCommand(
		MAC_OSASCRIPT,
		["-e", macVisibilityScript(false), appName],
		SCRIPT_TIMEOUT_MS,
		signal,
	).catch(() => null);
	if (!hide || hide.code !== 0) return null;
	await delay(HIDE_SETTLE_MS);
	return appName;
}

async function restoreApp(appName: string): Promise<void> {
	await runCommand(
		MAC_OSASCRIPT,
		["-e", macVisibilityScript(true), appName],
		SCRIPT_TIMEOUT_MS,
		new AbortController().signal,
	).catch(() => undefined);
}

async function readCapture(file: string): Promise<Buffer | null> {
	const data = await readFile(file).catch(() => null);
	if (!data || data.length === 0 || data.length > MAX_IMAGE_BYTES) return null;
	if (!data.subarray(0, 8).equals(PNG_SIGNATURE)) throw new Error("capture-failed");
	return data;
}

export async function captureMacScreenshot(
	token: string,
	_locale: "zh" | "en",
	signal: AbortSignal,
	hideWindow = true,
): Promise<string | null> {
	if (!/^[a-f0-9]{32}$/.test(token)) throw new Error("invalid screenshot token");
	if (signal.aborted) return null;
	let hiddenApp: string | null = null;
	if (hideWindow) hiddenApp = await hideFrontmostApp(token, signal);
	const dir = await mkdtemp(join(tmpdir(), "pi-web-ui-shot-"));
	const file = join(dir, "capture.png");
	try {
		const result = await runCommand(MAC_SCREENCAPTURE, macScreenshotArgs(file), CAPTURE_TIMEOUT_MS, signal);
		if (result.timedOut) throw new Error("screenshot-timeout");
		if (result.aborted) return null;
		const png = await readCapture(file);
		return png ? `data:image/png;base64,${png.toString("base64")}` : null;
	} finally {
		await rm(dir, { recursive: true, force: true }).catch(() => undefined);
		if (hiddenApp) await restoreApp(hiddenApp);
	}
}
