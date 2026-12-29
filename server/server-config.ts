import { chmodSync, constants, copyFileSync, mkdirSync, readFileSync, statSync } from "node:fs";
import { chmod } from "node:fs/promises";
import { dirname, join } from "node:path";
import { createHash, randomBytes } from "node:crypto";
import { writeAtomic } from "./atomic-file.js";

export type ServerFileConfig = {
	port?: number;
	host?: string;
	token?: string;
	allowHosts?: string;
	allowOrigins?: string;
	allowMultiInstance?: boolean;
	engine?: string;
	sdk?: string;
	locale?: string;
	localeBaseUrl?: string;
	tabs?: string;
	faviconColor?: string;
	instanceName?: string;
	serviceName?: string;
	shell?: string;
	bashTimeoutSec?: number;
	toolTimeoutMs?: number;
	gitTimeoutMs?: number;
	healthTimeoutMs?: number;
	visionTimeoutMs?: number;
	stallNotifyMs?: number;
	offlineRowsTtlMs?: number;
	pathCapture?: boolean;
	pathCaptureTimeoutMs?: number;
	historyWindow?: number;
	maxSubagents?: number;
	subagentAutoWakeMaxTurns?: number;
	subagentLedgerMaxRuns?: number;
	subagentMaxSpawnsPerRun?: number;
	subagentRecycleMs?: number;
	toolLazyLoading?: boolean;
	unattendedApprovalTimeout?: number;
	uploadRetentionDays?: number;
	terminalIdleLines?: number;
	terminalIdleMs?: number;
	gitExtensionCheck?: boolean;
	execLookup?: string;
	loadTiming?: boolean;
	pluginCatalogInstall?: boolean;
	pluginCatalogUrl?: string;
	presetCatalogUrl?: string;
	presetGh?: string;
	presetRepo?: string;
	presetToken?: string;
	jpushApnsProduction?: boolean;
	jpushAppKey?: string;
	jpushMasterSecret?: string;
};

let activeServerConfig: ServerFileConfig = {};

export function setActiveServerConfig(cfg: ServerFileConfig): void {
	activeServerConfig = cfg;
}

export function getActiveServerConfig(): ServerFileConfig {
	return activeServerConfig;
}

export function resolveConfigEnv(
	key: keyof ServerFileConfig,
	envName: string,
	env: Record<string, string | undefined> = process.env,
): string | undefined {
	const fromEnv = env[envName];
	if (fromEnv !== undefined && fromEnv !== "") return fromEnv;
	const fromCfg = activeServerConfig[key];
	if (fromCfg === undefined || fromCfg === null) return undefined;
	if (typeof fromCfg === "boolean") return fromCfg ? "1" : "0";
	return String(fromCfg);
}

export const CONFIG_FILE_MODE = 0o600;
export const DATA_DIR_MODE = 0o700;

const POSIX = process.platform !== "win32";
const FILE_NAME = "server-config.json";

const BACKUP_PREFIX = `${FILE_NAME}.corrupt-`;
const LOOPBACK = new Set(["127.0.0.1", "::1", "::ffff:127.0.0.1"]);

export type ServerConfigState = "absent" | "ok" | "corrupt";

export interface ServerConfigLoad {
	state: ServerConfigState;

	config: ServerFileConfig;

	error: string;
}

export function configFilePath(dataDir: string): string {
	return join(dataDir, FILE_NAME);
}

export function readServerFileConfig(dataDir: string): ServerConfigLoad {
	const file = configFilePath(dataDir);
	let raw: string;
	try {
		raw = readFileSync(file, "utf8");
	} catch (error) {
		if ((error as NodeJS.ErrnoException).code === "ENOENT") return { state: "absent", config: {}, error: "" };
		return corruptLoad(file, "", `读取失败：${describeFsError(error)}`);
	}
	let parsed: unknown;
	try {
		parsed = JSON.parse(raw);
	} catch (error) {
		return corruptLoad(file, raw, `JSON 解析失败：${(error as Error).message}`);
	}
	if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) {
		return corruptLoad(file, raw, `顶层不是 JSON 对象（${Array.isArray(parsed) ? "数组" : typeof parsed}）`);
	}
	return { state: "ok", config: normalizeServerFileConfig(parsed as Record<string, unknown>), error: "" };
}

export function loadServerFileConfig(dataDir: string): ServerFileConfig {
	return readServerFileConfig(dataDir).config;
}

export async function saveServerFileConfig(dataDir: string, cfg: ServerFileConfig): Promise<void> {
	ensurePrivateDataDir(dataDir);
	const file = configFilePath(dataDir);

	await writeAtomic(file, `${JSON.stringify(cfg, null, "\t")}\n`, { mode: CONFIG_FILE_MODE });
	await chmodConfigFile(file);
}

export function ensurePrivateDataDir(dataDir: string): void {
	mkdirSync(dataDir, { recursive: true, mode: DATA_DIR_MODE });
	if (!POSIX) return;
	try {
		if ((statSync(dataDir).mode & 0o077) !== 0) chmodSync(dataDir, DATA_DIR_MODE);
	} catch (error) {
		console.warn(`[config] 无法把数据目录 ${dataDir} 收紧为 0700：${describeFsError(error)}`);
	}
}

export function generateTemporaryToken(): string {
	return randomBytes(24).toString("hex");
}

async function chmodConfigFile(file: string): Promise<void> {
	if (!POSIX) return;
	try {
		await chmod(file, CONFIG_FILE_MODE);
	} catch (error) {
		const code = (error as NodeJS.ErrnoException).code;

		if (code === "ENOSYS" || code === "ENOTSUP" || code === "EOPNOTSUPP") {
			console.warn(`[config] ${file} 所在文件系统不支持 POSIX 权限位（${code}），无法收紧为 0600`);
			return;
		}
		throw new Error(`无法把 ${file} 收紧为 0600：${describeFsError(error)}`);
	}
}

function corruptLoad(file: string, raw: string, reason: string): ServerConfigLoad {
	const backup = preserveCorruptFile(file, raw);
	return {
		state: "corrupt",
		config: { token: generateTemporaryToken() },
		error: backup ? `${reason}（原文件已备份为 ${backup}）` : reason,
	};
}

function preserveCorruptFile(file: string, raw: string): string {
	if (!raw) return "";
	const digest = createHash("sha256").update(raw).digest("hex").slice(0, 8);
	const name = `${BACKUP_PREFIX}${digest}.json`;
	try {
		copyFileSync(file, join(dirname(file), name), constants.COPYFILE_EXCL);
	} catch (error) {
		if ((error as NodeJS.ErrnoException).code !== "EEXIST") {
			console.warn(`[config] 备份损坏的配置文件 ${file} 失败：${describeFsError(error)}`);
			return "";
		}
	}
	return name;
}

const STRING_CFG_KEYS: readonly (keyof ServerFileConfig)[] = [
	"engine",
	"sdk",
	"locale",
	"localeBaseUrl",
	"tabs",
	"faviconColor",
	"instanceName",
	"serviceName",
	"shell",
	"execLookup",
	"pluginCatalogUrl",
	"presetCatalogUrl",
	"presetGh",
	"presetRepo",
	"presetToken",
	"jpushAppKey",
	"jpushMasterSecret",
];

const NUMBER_CFG_KEYS: readonly (keyof ServerFileConfig)[] = [
	"bashTimeoutSec",
	"toolTimeoutMs",
	"gitTimeoutMs",
	"healthTimeoutMs",
	"visionTimeoutMs",
	"stallNotifyMs",
	"offlineRowsTtlMs",
	"pathCaptureTimeoutMs",
	"historyWindow",
	"maxSubagents",
	"subagentAutoWakeMaxTurns",
	"subagentLedgerMaxRuns",
	"subagentMaxSpawnsPerRun",
	"subagentRecycleMs",
	"unattendedApprovalTimeout",
	"uploadRetentionDays",
	"terminalIdleLines",
	"terminalIdleMs",
];

const BOOLEAN_CFG_KEYS: readonly (keyof ServerFileConfig)[] = [
	"allowMultiInstance",
	"pathCapture",
	"toolLazyLoading",
	"gitExtensionCheck",
	"loadTiming",
	"pluginCatalogInstall",
	"jpushApnsProduction",
];

function normalizeServerFileConfig(parsed: Record<string, unknown>): ServerFileConfig {
	const out: ServerFileConfig = {};
	if (typeof parsed.port === "number" && Number.isInteger(parsed.port)) out.port = parsed.port;
	if (typeof parsed.host === "string" && parsed.host.trim()) out.host = parsed.host.trim();
	if (typeof parsed.token === "string") out.token = parsed.token;
	if (typeof parsed.allowHosts === "string") out.allowHosts = parsed.allowHosts;
	if (Array.isArray(parsed.allowHosts))
		out.allowHosts = parsed.allowHosts.filter((s) => typeof s === "string").join(",");
	if (typeof parsed.allowOrigins === "string") out.allowOrigins = parsed.allowOrigins;
	if (Array.isArray(parsed.allowOrigins))
		out.allowOrigins = parsed.allowOrigins.filter((s) => typeof s === "string").join(",");
	for (const k of STRING_CFG_KEYS) {
		const v = parsed[k];
		if (typeof v === "string" && v.trim()) (out as Record<string, unknown>)[k] = v.trim();
	}
	for (const k of NUMBER_CFG_KEYS) {
		const v = parsed[k];
		if (typeof v === "number" && Number.isFinite(v)) (out as Record<string, unknown>)[k] = v;
	}
	for (const k of BOOLEAN_CFG_KEYS) {
		const v = parsed[k];
		if (typeof v === "boolean") (out as Record<string, unknown>)[k] = v;
	}
	return out;
}

function describeFsError(error: unknown): string {
	const code = (error as NodeJS.ErrnoException)?.code;
	const message = error instanceof Error ? error.message : String(error);
	return code ? `${code} ${message}` : message;
}

export function isLoopbackAddress(remoteAddress: string | undefined): boolean {
	if (!remoteAddress) return false;
	const ip = remoteAddress.trim().toLowerCase();
	if (LOOPBACK.has(ip)) return true;
	if (ip === "127.0.0.1" || ip.startsWith("127.")) return true;
	if (ip.startsWith("::ffff:127.")) return true;
	return false;
}

export function tokenWarning(token: string): string {
	if (!token) return "";
	if (token.length < 8) return "口令短于 8 字符，局域网暴露时建议更长。";
	return "";
}
