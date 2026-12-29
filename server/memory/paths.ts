import { createHash } from "node:crypto";
import { mkdirSync } from "node:fs";
import { basename, join, posix, resolve } from "node:path";
import { assertInsideRoots } from "../core/runtime/path-boundary.js";
import type { MemoryCaller } from "./types.js";

const SCOPE_SEGMENT_RE = /^[A-Za-z0-9][A-Za-z0-9._-]{0,63}$/;
const RESERVED_SCOPES = new Set([".index", "node_modules", ".git"]);

const MULTI_SEGMENT_NAMESPACES = new Set(["bot", "plugin", "workspace"]);

const MEMORY_MAX_FOLDER_DEPTH = 8;

export function memoryBaseDir(dataDir: string): string {
	return join(resolve(dataDir), "memory");
}

export function memoryIndexDir(dataDir: string): string {
	return join(memoryBaseDir(dataDir), ".index");
}

export function normalizeMemoryScope(rawScope: string): string {
	const raw = String(rawScope ?? "")
		.trim()
		.replace(/\\/g, "/");
	if (!raw) throw new Error("Memory scope cannot be empty");
	if (raw.startsWith("/") || /^[A-Za-z]:/.test(raw)) {
		throw new Error(`Memory scope must be relative: ${rawScope}`);
	}
	const parts = raw.split("/").filter((p) => p !== "" && p !== ".");
	if (parts.length === 0 || parts.length > 4) {
		throw new Error(`Invalid memory scope depth: ${rawScope}`);
	}
	for (const seg of parts) {
		if (seg === ".." || RESERVED_SCOPES.has(seg) || !SCOPE_SEGMENT_RE.test(seg)) {
			throw new Error(`Invalid memory scope segment "${seg}" in "${rawScope}"`);
		}
	}
	return parts.join("/");
}

export function normalizeMemoryDocPath(rawPath: string): string {
	let raw = String(rawPath ?? "")
		.trim()
		.replace(/\\/g, "/");
	if (!raw) throw new Error("Memory document path cannot be empty");
	if (raw.startsWith("/") || /^[A-Za-z]:/.test(raw)) {
		throw new Error(`Memory document path must be relative: ${rawPath}`);
	}
	if (!raw.toLowerCase().endsWith(".md")) {
		raw = `${raw}.md`;
	}
	return normalizeMemoryRelSegments(raw, `memory document path "${rawPath}"`);
}

export function normalizeMemoryFolderPath(rawPath: string): string {
	const raw = String(rawPath ?? "")
		.trim()
		.replace(/\\/g, "/");
	if (!raw) throw new Error("Memory folder path cannot be empty");
	if (raw.startsWith("/") || /^[A-Za-z]:/.test(raw)) {
		throw new Error(`Memory folder path must be relative: ${rawPath}`);
	}
	const normalized = normalizeMemoryRelSegments(raw, `memory folder path "${rawPath}"`);
	if (normalized.split("/").length > MEMORY_MAX_FOLDER_DEPTH) {
		throw new Error(`Memory folder path is too deep (max ${MEMORY_MAX_FOLDER_DEPTH}): ${rawPath}`);
	}
	return normalized;
}

function normalizeMemoryRelSegments(raw: string, label: string): string {
	const normalized = posix.normalize(raw);
	if (normalized === "." || normalized === ".." || normalized.startsWith("../") || normalized.startsWith("/")) {
		throw new Error(`Memory path escapes scope: ${label}`);
	}
	for (const seg of normalized.split("/")) {
		if (!seg || seg === "." || seg === ".." || seg.startsWith(".") || /[<>:"|?*\x00-\x1f]/.test(seg)) {
			throw new Error(`Invalid memory path segment "${seg}" in ${label}`);
		}
	}
	return normalized;
}

export function scopeOfMemorySegments(parts: readonly string[]): string {
	const clean = parts.filter(Boolean);
	if (clean.length === 0) throw new Error("Memory path cannot be empty");
	return MULTI_SEGMENT_NAMESPACES.has(clean[0]) && clean.length >= 2 ? `${clean[0]}/${clean[1]}` : clean[0];
}

export function scopeOfMemoryPath(path: string): string {
	return scopeOfMemorySegments(
		String(path ?? "")
			.trim()
			.replace(/\\/g, "/")
			.split("/")
			.filter(Boolean),
	);
}

export function resolveScopeRoot(dataDir: string, scope: string, ensure = false): { scope: string; root: string } {
	const cleanScope = normalizeMemoryScope(scope);
	const base = memoryBaseDir(dataDir);
	if (ensure) mkdirSync(base, { recursive: true });
	const root = join(base, ...cleanScope.split("/"));
	assertInsideRoots(root, [base], "memory scope");
	if (ensure) mkdirSync(root, { recursive: true });
	return { scope: cleanScope, root };
}

export function resolveMemoryDocFullPath(
	dataDir: string,
	scope: string,
	relPath: string,
	ensureScopeDir = false,
): { scope: string; relPath: string; scopeRoot: string; fullPath: string } {
	const { scope: cleanScope, root: scopeRoot } = resolveScopeRoot(dataDir, scope, ensureScopeDir);
	const cleanRel = normalizeMemoryDocPath(relPath);
	const fullPath = join(scopeRoot, ...cleanRel.split("/"));
	assertInsideRoots(fullPath, [scopeRoot], "memory document");
	return { scope: cleanScope, relPath: cleanRel, scopeRoot, fullPath };
}

export function assertCallerScopeAccess(caller: MemoryCaller, scope: string): void {
	const allowed = caller.allowedScopes;
	if (!allowed || allowed.length === 0) return;
	if (allowed.includes("*")) return;
	for (const pattern of allowed) {
		const clean = pattern.trim().replace(/\\/g, "/").replace(/\/+$/, "");
		if (!clean) continue;
		if (clean === scope) return;
		if (clean.endsWith("/*")) {
			const prefix = clean.slice(0, -1);
			if (scope.startsWith(prefix) || scope === clean.slice(0, -2)) return;
		}
	}
	throw new Error(`Caller "${caller.kind}:${caller.id}" is not authorized for memory scope "${scope}"`);
}

export function workspaceScopeForCwd(cwd: string): string {
	const resolved = resolve(String(cwd || process.cwd()));
	const base = basename(resolved)
		.toLowerCase()
		.replace(/[^a-z0-9._-]+/g, "-")
		.replace(/^[^a-z0-9]+|[-_.]+$/g, "")
		.slice(0, 40);
	const hash = createHash("sha256").update(resolved).digest("hex").slice(0, 6);
	const segment = base ? `${base}-${hash}` : `ws-${hash}`;
	return `workspace/${segment}`;
}

export function isUniversalMemoryScope(scope: string): boolean {
	const s = String(scope ?? "")
		.trim()
		.replace(/\\/g, "/");
	return s === "global" || s.startsWith("workspace/") || s.startsWith("bot/") || s.startsWith("plugin/");
}
