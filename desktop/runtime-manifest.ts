import { createHash, createPublicKey, verify as cryptoVerify } from "node:crypto";

export const RUNTIME_MANIFEST_SCHEMA_VERSION = 1;

export type RuntimeErrorCode = "manifest" | "unsupported" | "corrupt" | "busy" | "health";

export type RuntimePayloadKind = "core" | "natives";

export type RuntimePlatform = "win32" | "darwin" | "linux";

export type RuntimeArch = "x64" | "arm64";

export interface RuntimePayload {
	kind: RuntimePayloadKind;
	platform: RuntimePlatform;
	arch: RuntimeArch;

	url: string;
	size: number;
	sha256: string;
}

export interface RuntimeManifest {
	schemaVersion: number;
	version: string;
	nativesVersion: string | null;

	protocol: number;

	minShell: number;
	createdAt: string | null;
	payloads: RuntimePayload[];
}

export const RUNTIME_ALLOWED_TOP_LEVEL = [
	"dist",
	"web",
	"bin",
	"node_modules",
	"themes",
	"plugins",
	"plugin-sdk",
	"docs",
	"package.json",
] as const;

export const RUNTIME_ALLOWED_FILES = ["package.json"] as const;

const SAFE_VERSION = /^[0-9A-Za-z][0-9A-Za-z.+_-]{0,63}$/;
const SHA256_HEX = /^[0-9a-f]{64}$/;

export function isSafeRuntimeVersion(value: unknown): value is string {
	return typeof value === "string" && SAFE_VERSION.test(value);
}

function isPositiveInt(value: unknown): value is number {
	return typeof value === "number" && Number.isInteger(value) && value > 0;
}

function isSha256(value: unknown): value is string {
	return typeof value === "string" && SHA256_HEX.test(value);
}

const PLATFORMS: RuntimePlatform[] = ["win32", "darwin", "linux"];
const ARCHES: RuntimeArch[] = ["x64", "arm64"];

function parsePayload(raw: unknown): RuntimePayload | null {
	if (typeof raw !== "object" || raw === null) return null;
	const value = raw as Record<string, unknown>;
	if (value.kind !== "core" && value.kind !== "natives") return null;
	if (!PLATFORMS.includes(value.platform as RuntimePlatform)) return null;
	if (!ARCHES.includes(value.arch as RuntimeArch)) return null;
	if (typeof value.url !== "string" || value.url.length === 0) return null;
	if (!isPositiveInt(value.size)) return null;
	if (!isSha256(value.sha256)) return null;
	return {
		kind: value.kind,
		platform: value.platform as RuntimePlatform,
		arch: value.arch as RuntimeArch,
		url: value.url,
		size: value.size,
		sha256: value.sha256,
	};
}

export function parseRuntimeManifest(raw: unknown): RuntimeManifest | null {
	if (typeof raw !== "object" || raw === null) return null;
	const value = raw as Record<string, unknown>;
	if (value.schemaVersion !== RUNTIME_MANIFEST_SCHEMA_VERSION) return null;
	if (!isSafeRuntimeVersion(value.version)) return null;
	if (
		value.nativesVersion !== null &&
		value.nativesVersion !== undefined &&
		!isSafeRuntimeVersion(value.nativesVersion)
	)
		return null;
	if (!isPositiveInt(value.protocol)) return null;
	if (!isPositiveInt(value.minShell)) return null;
	if (!Array.isArray(value.payloads) || value.payloads.length === 0) return null;
	const payloads: RuntimePayload[] = [];
	for (const item of value.payloads) {
		const payload = parsePayload(item);
		if (!payload) return null;
		payloads.push(payload);
	}
	return {
		schemaVersion: RUNTIME_MANIFEST_SCHEMA_VERSION,
		version: value.version,
		nativesVersion: typeof value.nativesVersion === "string" ? value.nativesVersion : null,
		protocol: value.protocol,
		minShell: value.minShell,
		createdAt: typeof value.createdAt === "string" ? value.createdAt : null,
		payloads,
	};
}

export function verifyManifestSignature(input: {
	manifestText: string;
	signatureBase64: string;
	publicKeyPem: string;
}): boolean {
	if (!input.publicKeyPem.trim() || !input.signatureBase64.trim()) return false;
	let key;
	let signature: Buffer;
	try {
		key = createPublicKey(input.publicKeyPem);
		signature = Buffer.from(input.signatureBase64, "base64");
	} catch {
		return false;
	}
	if (signature.length !== 64) return false;
	try {
		return cryptoVerify(null, Buffer.from(input.manifestText, "utf8"), key, signature);
	} catch {
		return false;
	}
}

export function sha256Hex(data: Buffer | string): string {
	return createHash("sha256").update(data).digest("hex");
}

export function verifyPayloadBytes(data: Buffer, payload: Pick<RuntimePayload, "size" | "sha256">): boolean {
	return data.length === payload.size && sha256Hex(data) === payload.sha256;
}

export function selectPayload(
	manifest: RuntimeManifest,
	target: { platform: RuntimePlatform; arch: RuntimeArch; kind?: RuntimePayloadKind },
): RuntimePayload | null {
	const kind = target.kind ?? "core";
	return (
		manifest.payloads.find((p) => p.kind === kind && p.platform === target.platform && p.arch === target.arch) ?? null
	);
}

export interface ShellFacts {
	protocol: number;
	capability: number;
	platform: RuntimePlatform;
	arch: RuntimeArch;

	installedVersion?: string | null;
}

export type CompatibilityResult =
	| { ok: true; core: RuntimePayload; natives: RuntimePayload | null }
	| { ok: false; code: RuntimeErrorCode; reason: string };

export function checkRuntimeCompatibility(manifest: RuntimeManifest, shell: ShellFacts): CompatibilityResult {
	const core = selectPayload(manifest, { platform: shell.platform, arch: shell.arch, kind: "core" });
	if (!core) {
		return { ok: false, code: "unsupported", reason: `清单里没有 ${shell.platform}-${shell.arch} 的 core 载荷` };
	}
	const natives = selectPayload(manifest, { platform: shell.platform, arch: shell.arch, kind: "natives" });
	if (manifest.protocol !== shell.protocol) {
		return {
			ok: false,
			code: "unsupported",
			reason: `运行时协议 ${manifest.protocol} 与壳 ${shell.protocol} 不一致，需要先更新桌面壳`,
		};
	}
	if (manifest.minShell > shell.capability) {
		return {
			ok: false,
			code: "unsupported",
			reason: `运行时要求壳能力 ≥ ${manifest.minShell}，当前 ${shell.capability}，需要先更新桌面壳`,
		};
	}
	if (shell.installedVersion && compareVersions(manifest.version, shell.installedVersion) <= 0) {
		return {
			ok: false,
			code: "unsupported",
			reason: `清单版本 ${manifest.version} 不高于已安装 ${shell.installedVersion}（防降级）`,
		};
	}
	return { ok: true, core, natives };
}

import { compareVersions } from "../shared/version-compare.js";

export { compareVersions };

export type ArchiveEntryVerdict = { ok: true } | { ok: false; reason: string };

export function checkArchiveEntryPath(name: string): ArchiveEntryVerdict {
	if (typeof name !== "string" || name.length === 0) return { ok: false, reason: "空条目名" };
	if (name.includes("\0")) return { ok: false, reason: "条目名含 NUL" };
	if (/^[A-Za-z]:/.test(name)) return { ok: false, reason: `盘符路径：${name}` };
	if (name.startsWith("/") || name.startsWith("\\")) return { ok: false, reason: `绝对路径：${name}` };

	const normalized = name.replace(/\\/g, "/").replace(/^(\.\/)+/, "");
	const segments = normalized.split("/").filter((segment) => segment.length > 0);
	if (segments.length === 0) return { ok: true };
	const top = segments[0];
	if (!top || segments.includes("..")) return { ok: false, reason: `路径穿越：${name}` };
	if (top === ".") return { ok: false, reason: `路径穿越：${name}` };
	if (!(RUNTIME_ALLOWED_TOP_LEVEL as readonly string[]).includes(top))
		return { ok: false, reason: `不在允许顶层内：${name}` };
	return { ok: true };
}

export function checkArchiveEntryType(type: string | undefined, name: string): ArchiveEntryVerdict {
	if (type === "SymbolicLink" || type === "Link") return { ok: false, reason: `拒绝链接条目：${name}` };
	if (type === "CharacterDevice" || type === "BlockDevice" || type === "FIFO")
		return { ok: false, reason: `拒绝特殊文件：${name}` };
	return { ok: true };
}
