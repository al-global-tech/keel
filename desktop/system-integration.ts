import { spawn } from "node:child_process";
import { existsSync, statSync } from "node:fs";
import { win32 } from "node:path";

export const INTEGRATION_APP_NAME = "Pi Web UI";

export const INTEGRATION_APP_ID = "PiWebUI.Desktop";
export const BROWSER_PROG_ID = `${INTEGRATION_APP_ID}.Html`;
export const CAPABILITIES_KEY = "Software\\PiWebUI\\Capabilities";
export const REGISTERED_APPLICATIONS_KEY = "Software\\RegisteredApplications";

export const BROWSER_CLIENT_KEY = `Software\\Clients\\StartMenuInternet\\${INTEGRATION_APP_ID}`;
const CLASSES_KEY = "Software\\Classes";
const URL_CHOICE_KEY = "Software\\Microsoft\\Windows\\Shell\\Associations\\UrlAssociations";
const FILE_CHOICE_KEY = "Software\\Microsoft\\Windows\\Shell\\Associations\\FileExts";

export const MAX_ASSOCIATED_EXTENSIONS = 32;

export const DEFAULT_ASSOCIATION_EXTENSIONS = [".pdf", ".docx", ".xlsx", ".pptx"] as const;

export type RegistryAction =
	| { op: "set"; key: string; name: string | null; value: string }
	| { op: "deleteValue"; key: string; name: string }
	| { op: "deleteKey"; key: string };

export interface FileAssociationState {
	ext: string;
	progId: string;

	registered: boolean;

	isDefault: boolean;
}

export interface SystemIntegrationState {
	supported: boolean;
	platform: string;

	packaged: boolean;
	exePath: string;

	registered: boolean;

	stale: boolean;
	registeredExe: string | null;
	browser: { progId: string; registered: boolean; isDefault: boolean };
	files: FileAssociationState[];
}

export interface RegistryRunResult {
	ok: boolean;
	stdout: string;
	stderr: string;
}

export type RegistryRunner = (args: string[]) => Promise<RegistryRunResult>;

export interface CollectOpenTargetsOptions {
	exists?: (path: string) => boolean;
	isFile?: (path: string) => boolean;
	cwd?: string;
}

export interface OpenTargets {
	files: string[];
	urls: string[];
}

export function normalizeExtension(value: string): string | null {
	const trimmed = String(value ?? "")
		.trim()
		.toLowerCase();
	if (!trimmed) return null;
	const withDot = trimmed.startsWith(".") ? trimmed : `.${trimmed}`;
	return /^\.[a-z0-9][a-z0-9._-]{0,31}$/.test(withDot) ? withDot : null;
}

export function normalizeExtensions(values: readonly string[]): string[] {
	const out: string[] = [];
	for (const value of values) {
		const ext = normalizeExtension(value);
		if (!ext || out.includes(ext)) continue;
		out.push(ext);
		if (out.length >= MAX_ASSOCIATED_EXTENSIONS) break;
	}
	return out;
}

export function fileProgId(ext: string): string {
	const normalized = normalizeExtension(ext);
	if (!normalized) throw new Error(`Invalid extension: ${String(ext)}`);
	return `${INTEGRATION_APP_ID}${normalized}`;
}

export function shellCommand(exePath: string): string {
	return `"${exePath}" "%1"`;
}

export function browserRegistrationActions(exePath: string): RegistryAction[] {
	const progIdKey = `${CLASSES_KEY}\\${BROWSER_PROG_ID}`;
	const icon = `"${exePath}",0`;
	return [
		{ op: "set", key: progIdKey, name: null, value: INTEGRATION_APP_NAME },
		{ op: "set", key: progIdKey, name: "FriendlyTypeName", value: INTEGRATION_APP_NAME },
		{ op: "set", key: `${progIdKey}\\DefaultIcon`, name: null, value: icon },
		{ op: "set", key: `${progIdKey}\\shell\\open\\command`, name: null, value: shellCommand(exePath) },

		{ op: "set", key: BROWSER_CLIENT_KEY, name: null, value: INTEGRATION_APP_NAME },
		{ op: "set", key: `${BROWSER_CLIENT_KEY}\\DefaultIcon`, name: null, value: icon },
		{ op: "set", key: `${BROWSER_CLIENT_KEY}\\shell\\open\\command`, name: null, value: shellCommand(exePath) },
		{ op: "set", key: CAPABILITIES_KEY, name: null, value: INTEGRATION_APP_NAME },
		{ op: "set", key: CAPABILITIES_KEY, name: "ApplicationName", value: INTEGRATION_APP_NAME },
		{
			op: "set",
			key: CAPABILITIES_KEY,
			name: "ApplicationDescription",
			value: "Pi Web UI — browser, agent and workspace in one window",
		},
		{ op: "set", key: CAPABILITIES_KEY, name: "ApplicationIcon", value: icon },
		{ op: "set", key: `${CAPABILITIES_KEY}\\UrlAssociations`, name: "http", value: BROWSER_PROG_ID },
		{ op: "set", key: `${CAPABILITIES_KEY}\\UrlAssociations`, name: "https", value: BROWSER_PROG_ID },
		{ op: "set", key: REGISTERED_APPLICATIONS_KEY, name: INTEGRATION_APP_NAME, value: CAPABILITIES_KEY },
	];
}

export function fileRegistrationActions(exePath: string, extensions: readonly string[]): RegistryAction[] {
	const exts = normalizeExtensions(extensions);
	if (!exts.length) return [];
	const actions: RegistryAction[] = [];
	const icon = `"${exePath}",0`;
	for (const ext of exts) {
		const progId = fileProgId(ext);
		const progIdKey = `${CLASSES_KEY}\\${progId}`;
		actions.push(
			{ op: "set", key: progIdKey, name: null, value: `${ext.slice(1).toUpperCase()} document` },
			{ op: "set", key: progIdKey, name: "FriendlyTypeName", value: `${ext.slice(1).toUpperCase()} document` },
			{ op: "set", key: `${progIdKey}\\DefaultIcon`, name: null, value: icon },
			{ op: "set", key: `${progIdKey}\\shell\\open\\command`, name: null, value: shellCommand(exePath) },

			{ op: "set", key: `${CLASSES_KEY}\\${ext}\\OpenWithProgids`, name: progId, value: "" },
			{ op: "set", key: `${CAPABILITIES_KEY}\\FileAssociations`, name: ext, value: progId },
		);
	}
	return actions;
}

export function browserRemovalActions(): RegistryAction[] {
	return [
		{ op: "deleteKey", key: `${CLASSES_KEY}\\${BROWSER_PROG_ID}` },
		{ op: "deleteKey", key: BROWSER_CLIENT_KEY },
		{ op: "deleteValue", key: `${CAPABILITIES_KEY}\\UrlAssociations`, name: "http" },
		{ op: "deleteValue", key: `${CAPABILITIES_KEY}\\UrlAssociations`, name: "https" },
	];
}

export function fileRemovalActions(extensions: readonly string[]): RegistryAction[] {
	const actions: RegistryAction[] = [];
	for (const ext of normalizeExtensions(extensions)) {
		const progId = fileProgId(ext);
		actions.push(
			{ op: "deleteKey", key: `${CLASSES_KEY}\\${progId}` },
			{ op: "deleteValue", key: `${CLASSES_KEY}\\${ext}\\OpenWithProgids`, name: progId },
			{ op: "deleteValue", key: `${CAPABILITIES_KEY}\\FileAssociations`, name: ext },
		);
	}
	return actions;
}

export function removalActions(extensions: readonly string[]): RegistryAction[] {
	return [
		...browserRemovalActions(),
		...fileRemovalActions(extensions),
		{ op: "deleteValue", key: REGISTERED_APPLICATIONS_KEY, name: INTEGRATION_APP_NAME },
		{ op: "deleteKey", key: "Software\\PiWebUI" },
	];
}

export interface IntegrationSelection {
	browser: boolean;
	extensions: readonly string[];
}

export function reconcileIntegrationSelection(
	stored: IntegrationSelection,
	state: SystemIntegrationState,
): { browser: boolean; extensions: string[] } {
	return {
		browser: stored.browser || state.browser.registered,
		extensions: normalizeExtensions([
			...stored.extensions,
			...state.files.filter((file) => file.registered).map((file) => file.ext),
		]),
	};
}

export function planIntegrationActions(
	current: IntegrationSelection,
	next: IntegrationSelection,
	exePath: string,
): RegistryAction[] {
	const currentExts = normalizeExtensions(current.extensions);
	const nextExts = normalizeExtensions(next.extensions);
	const removed = currentExts.filter((ext) => !nextExts.includes(ext));
	const actions: RegistryAction[] = [];
	actions.push(
		...(next.browser ? browserRegistrationActions(exePath) : browserRemovalActions()),
		...(removed.length ? fileRemovalActions(removed) : []),
		...(nextExts.length ? fileRegistrationActions(exePath, nextExts) : []),
	);
	if (!next.browser && nextExts.length === 0) {
		actions.push(
			{ op: "deleteValue", key: REGISTERED_APPLICATIONS_KEY, name: INTEGRATION_APP_NAME },
			{ op: "deleteKey", key: "Software\\PiWebUI" },
		);
	}
	return actions;
}

export function registryArgs(action: RegistryAction): string[] {
	const key = `HKCU\\${action.key}`;
	if (action.op === "deleteKey") return ["delete", key, "/f"];
	if (action.op === "deleteValue") return ["delete", key, "/v", action.name, "/f"];
	const nameArgs = action.name === null ? ["/ve"] : ["/v", action.name];
	return ["add", key, ...nameArgs, "/t", "REG_SZ", "/d", action.value, "/f"];
}

export function parseRegQueryValue(stdout: string, name: string): string | null {
	const wanted = name.toLowerCase();
	for (const line of stdout.split(/\r?\n/)) {
		const match = /^\s{2,}(.+?)\s{2,}REG_[A-Z_]+\s{2,}(.*)$/.exec(line);
		if (!match) continue;
		if ((match[1] ?? "").trim().toLowerCase() !== wanted) continue;
		return (match[2] ?? "").trim();
	}
	return null;
}

export function parseRegQueryValueNames(stdout: string): string[] {
	const names: string[] = [];
	for (const line of stdout.split(/\r?\n/)) {
		const match = /^\s{2,}(.+?)\s{2,}REG_[A-Z_]+\s{2,}(.*)$/.exec(line);
		if (!match) continue;
		const name = (match[1] ?? "").trim();
		if (name) names.push(name);
	}
	return names;
}

export function extractExeFromCommand(command: string | null): string | null {
	if (!command) return null;
	const trimmed = command.trim();
	if (!trimmed) return null;
	if (trimmed.startsWith('"')) {
		const end = trimmed.indexOf('"', 1);
		return end > 1 ? trimmed.slice(1, end) : null;
	}
	const space = trimmed.search(/\s/);
	return space === -1 ? trimmed : trimmed.slice(0, space);
}

export function samePath(a: string | null, b: string | null): boolean {
	if (!a || !b) return false;
	const norm = (value: string): string => value.replace(/\//g, "\\").replace(/\\+$/, "").toLowerCase();
	return norm(a) === norm(b);
}

function repairMojibake(value: string): string {
	if (!/[\u0080-\u00ff]/.test(value)) return value;
	try {
		const decoded = new TextDecoder("gbk", { fatal: true }).decode(Buffer.from(value, "latin1"));
		if (decoded !== value && /[\u4e00-\u9fff]/.test(decoded)) return decoded;
	} catch {

	}
	return value;
}

export function collectOpenTargets(argv: readonly string[], options: CollectOpenTargetsOptions = {}): OpenTargets {
	const exists = options.exists ?? ((p: string) => existsSync(p));
	const isFile = options.isFile ?? ((p: string) => safeIsFile(p));
	const cwd = options.cwd ?? process.cwd();
	const files: string[] = [];
	const urls: string[] = [];
	for (const raw of argv.slice(1)) {
		if (typeof raw !== "string") continue;
		const value = repairMojibake(raw.trim());
		if (!value || value.startsWith("-")) continue;
		if (/^https?:\/\//i.test(value) || /^file:\/\//i.test(value)) {
			if (!urls.includes(value)) urls.push(value);
			continue;
		}

		const absolute = win32.isAbsolute(value) ? value : win32.resolve(cwd, value);
		if (!exists(absolute) || !isFile(absolute)) continue;
		if (!files.includes(absolute)) files.push(absolute);
	}
	return { files, urls };
}

function safeIsFile(path: string): boolean {
	try {
		return statSync(path).isFile();
	} catch {
		return false;
	}
}

export function createRegistryRunner(executable = "reg.exe"): RegistryRunner {
	return (args) =>
		new Promise<RegistryRunResult>((resolveResult) => {
			let stdout = "";
			let stderr = "";
			let child;
			try {
				child = spawn(executable, args, { windowsHide: true, stdio: ["ignore", "pipe", "pipe"] });
			} catch (error) {
				resolveResult({ ok: false, stdout: "", stderr: error instanceof Error ? error.message : String(error) });
				return;
			}
			child.stdout?.on("data", (chunk: Buffer | string) => {
				stdout += chunk.toString();
			});
			child.stderr?.on("data", (chunk: Buffer | string) => {
				stderr += chunk.toString();
			});
			child.on("error", (error) => {
				resolveResult({ ok: false, stdout, stderr: stderr || error.message });
			});
			child.on("close", (code) => {
				resolveResult({ ok: code === 0, stdout, stderr });
			});
		});
}

export interface ApplyRegistryResult {
	ok: boolean;
	failed: RegistryAction[];
	error?: string;
}

export async function applyRegistryActions(
	actions: readonly RegistryAction[],
	runner: RegistryRunner,
): Promise<ApplyRegistryResult> {
	const failed: RegistryAction[] = [];
	let error: string | undefined;
	for (const action of actions) {
		const result = await runner(registryArgs(action));

		const deleting = action.op !== "set";
		if (result.ok || deleting) continue;
		failed.push(action);
		error = error ?? result.stderr.trim();
	}
	return { ok: failed.length === 0, failed, error };
}

async function queryValue(runner: RegistryRunner, key: string, name: string | null): Promise<string | null> {
	const args = ["query", `HKCU\\${key}`, ...(name === null ? ["/ve"] : ["/v", name])];
	const result = await runner(args);
	if (!result.ok) return null;
	if (name === null) return parseRegQueryValue(result.stdout, "(默认)") ?? defaultLineValue(result.stdout);
	return parseRegQueryValue(result.stdout, name);
}

function defaultLineValue(stdout: string): string | null {
	const rows = stdout
		.split(/\r?\n/)
		.map((line) => /^\s{2,}(.+?)\s{2,}REG_[A-Z_]+\s{2,}(.*)$/.exec(line))
		.filter((m): m is RegExpExecArray => m !== null);
	if (rows.length !== 1) return null;
	return (rows[0][2] ?? "").trim();
}

export interface ReadStateOptions {
	runner: RegistryRunner;
	exePath: string;
	extensions: readonly string[];
	platform?: NodeJS.Platform;
	packaged?: boolean;
}

export async function readIntegrationState(options: ReadStateOptions): Promise<SystemIntegrationState> {
	const platform = options.platform ?? process.platform;
	const supported = platform === "win32";
	const exts = normalizeExtensions(options.extensions);
	const state: SystemIntegrationState = {
		supported,
		platform,
		packaged: options.packaged ?? true,
		exePath: options.exePath,
		registered: false,
		stale: false,
		registeredExe: null,
		browser: { progId: BROWSER_PROG_ID, registered: false, isDefault: false },
		files: exts.map((ext) => ({ ext, progId: fileProgId(ext), registered: false, isDefault: false })),
	};
	if (!supported) return state;

	const runner = options.runner;
	const [command, clientCommand, urlChoice, registeredValue, capabilities] = await Promise.all([
		queryValue(runner, `${CLASSES_KEY}\\${BROWSER_PROG_ID}\\shell\\open\\command`, null),
		queryValue(runner, `${BROWSER_CLIENT_KEY}\\shell\\open\\command`, null),
		queryValue(runner, `${URL_CHOICE_KEY}\\https\\UserChoice`, "ProgId"),
		queryValue(runner, REGISTERED_APPLICATIONS_KEY, INTEGRATION_APP_NAME),
		runner(["query", `HKCU\\${CAPABILITIES_KEY}`]),
	]);

	const progIdExe = extractExeFromCommand(command);
	const clientExe = extractExeFromCommand(clientCommand);
	const browserExe = progIdExe ?? clientExe;
	const browserRegistered = command !== null || clientCommand !== null;
	state.registeredExe = browserExe;
	state.registered = browserRegistered || registeredValue !== null || capabilities.ok;
	state.stale = browserExe !== null && !samePath(browserExe, options.exePath);
	state.browser.registered = browserRegistered;

	state.browser.isDefault = urlChoice === BROWSER_PROG_ID;

	const perFile = await Promise.all(
		exts.map(async (ext) => {
			const progId = fileProgId(ext);
			const [openWith, choice, cmd] = await Promise.all([
				queryValue(runner, `${CLASSES_KEY}\\${ext}\\OpenWithProgids`, progId),
				queryValue(runner, `${FILE_CHOICE_KEY}\\${ext}\\UserChoice`, "ProgId"),
				queryValue(runner, `${CLASSES_KEY}\\${progId}\\shell\\open\\command`, null),
			]);
			const exe = extractExeFromCommand(cmd);
			return {
				ext,
				progId,
				registered: openWith !== null && samePath(exe, options.exePath),
				isDefault: choice === progId,
			} satisfies FileAssociationState;
		}),
	);
	state.files = perFile;
	return state;
}

export async function refreshStaleRegistration(
	state: SystemIntegrationState,
	runner: RegistryRunner,
	options: { browser: boolean } = { browser: true },
): Promise<boolean> {
	if (!state.supported || !state.registered || !state.stale) return false;
	const exts = state.files.map((file) => file.ext);
	const actions = [
		...(options.browser ? browserRegistrationActions(state.exePath) : []),
		...(exts.length ? fileRegistrationActions(state.exePath, exts) : []),
	];
	if (!actions.length) return false;
	return (await applyRegistryActions(actions, runner)).ok;
}
