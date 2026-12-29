import { existsSync, readFileSync, readdirSync, type Dirent } from "node:fs";
import {
	readFile as fspReadFile,
	readdir as fspReaddir,
	rm as fspRm,
	mkdir as fspMkdir,
	writeFile as fspWriteFile,
	appendFile as fspAppendFile,
	stat as fspStat,
} from "node:fs/promises";
import { dirname, join, relative, resolve } from "node:path";
import { isInsideRoots } from "./path-boundary.js";
import { runProcess } from "./run-process.js";
import { commitJsonQueued, readQueuedView, SETTINGS_SECRETS_KEY } from "./plugin-secrets.js";
import { createRequire } from "node:module";
import { compareVersions } from "./plugin-updater.js";

const rmwChains = new Map<string, Promise<unknown>>();

export function withFileRmwLockSync<T>(file: string, fn: () => T): T {
	if (rmwChains.has(resolve(file))) throw new Error("Plugin storage is busy; retry settings save");
	return fn();
}

export function withFileRmwLock<T>(file: string, fn: () => T): T | Promise<T> {
	const key = resolve(file);
	const prev = rmwChains.get(key);
	const result = prev ? (prev.then(fn, fn) as Promise<T>) : fn();
	if (result instanceof Promise) {
		const tail = result
			.then(
				() => undefined,
				() => undefined,
			)
			.finally(() => {
				if (rmwChains.get(key) === tail) rmwChains.delete(key);
			});
		rmwChains.set(key, tail);
		return tail.then(() => result);
	}
	return result;
}

export class PluginStorage {
	private cache: Record<string, unknown> | undefined;
	constructor(private readonly file: string) {}

	private readFromDisk(): Record<string, unknown> {
		let text: string;
		try {
			text = readFileSync(this.file, "utf8");
		} catch (err) {
			if ((err as NodeJS.ErrnoException).code === "ENOENT") return {};
			throw err;
		}
		const parsed: unknown = JSON.parse(text);
		if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) throw new Error("Invalid plugin storage");
		return parsed as Record<string, unknown>;
	}

	private load(): Record<string, unknown> {
		const queued = readQueuedView<Record<string, unknown>>(this.file);
		if (queued) {
			if (!queued || typeof queued !== "object" || Array.isArray(queued)) throw new Error("Invalid plugin storage");
			this.cache = queued;
			return queued;
		}
		const committed = this.readFromDisk();
		this.cache = committed;
		return this.cache;
	}

	private async commit(candidate: Record<string, unknown>): Promise<void> {
		const serialized = JSON.stringify(candidate);
		const committed = JSON.parse(serialized) as Record<string, unknown>;
		await commitJsonQueued(this.file, committed);
		this.cache = committed;
	}

	private async mutate(key: string, apply: (store: Record<string, unknown>) => boolean): Promise<void> {
		const run = (async (): Promise<void> => {
			await withFileRmwLock(this.file, async () => {

				const store = readQueuedView<Record<string, unknown>>(this.file) ?? this.readFromDisk();
				if (!apply(store)) return;
				await this.commit(store);
			});
		})();
		run.catch((err: unknown) => console.error(`[plugin-storage] ${key} 落盘失败：`, err));
		await run;
	}

	get<T>(key: string, fallback?: T): T | undefined {
		if (key === SETTINGS_SECRETS_KEY) return fallback;
		const v = this.load()[key];
		return v === undefined ? fallback : (v as T);
	}

	all(): Record<string, unknown> {
		return Object.fromEntries(Object.entries(this.load()).filter(([key]) => key !== SETTINGS_SECRETS_KEY));
	}

	set(key: string, value: unknown): Promise<void> {
		if (!key) throw new Error("storage.set: key 不能为空");
		if (key === SETTINGS_SECRETS_KEY) throw new Error("Reserved plugin storage key");
		return this.mutate(`set(${key})`, (store) => {
			store[key] = value;
			return true;
		});
	}

	has(key: string): boolean {
		return key !== SETTINGS_SECRETS_KEY && key in this.load();
	}

	keys(): string[] {
		return Object.keys(this.load()).filter((key) => key !== SETTINGS_SECRETS_KEY);
	}

	clear(preserveSettings = true): Promise<void> {
		return this.mutate("clear", (store) => {
			const candidate: Record<string, unknown> = {};
			if (SETTINGS_SECRETS_KEY in store) candidate[SETTINGS_SECRETS_KEY] = store[SETTINGS_SECRETS_KEY];
			if (preserveSettings && "settings" in store) candidate.settings = store.settings;
			for (const key of Object.keys(store)) delete store[key];
			Object.assign(store, candidate);
			return true;
		});
	}

	delete(key: string): Promise<void> {
		if (key === SETTINGS_SECRETS_KEY) throw new Error("Reserved plugin storage key");
		return this.mutate(`delete(${key})`, (store) => {
			if (!Object.hasOwn(store, key)) return false;
			delete store[key];
			return true;
		});
	}
}

export { PluginSecrets } from "./plugin-secrets.js";

const DEP_TIMEOUT_MS = 180_000;

export function depName(spec: string): string {
	const m = /^(?:(@[^/\s]+\/[^/\s@]+)|([^/\s@:.]+))(?:@[^/\s]*)?$/.exec(str(spec));
	if (!m) return spec;
	return m[1] ?? m[2] ?? spec;
}

function str(v: unknown): string {
	return typeof v === "string" ? v.trim() : "";
}

function isPlainPackageName(name: string): boolean {
	return /^(?:@[a-z\d](?:[a-z\d._-]*[a-z\d])?\/)?[a-z\d](?:[a-z\d._-]*[a-z\d])?$/i.test(name);
}

function depOnDisk(fromDir: string, name: string): boolean {
	let dir = fromDir;
	for (;;) {
		try {
			if (existsSync(join(dir, "node_modules", ...name.split("/"), "package.json"))) return true;
		} catch {}
		const up = dirname(dir);
		if (!up || up === dir) return false;
		dir = up;
	}
}

export function depRange(spec: string): string {
	const raw = str(spec);
	const name = depName(raw);
	if (!raw.startsWith(name)) return "";
	return raw.slice(name.length).replace(/^@/, "").trim();
}

function depRangeBounds(range: string): { low: string; high: string | null; exact: boolean } | null {
	const m = /^(\^|~|>=)?\s*v?(\d+\.\d+\.\d+(?:-[\w.]+)?)$/.exec(str(range));
	if (!m) return null;
	const base = m[2]!;
	const core = base
		.split("-")[0]!
		.split(".")
		.map((n) => parseInt(n, 10) || 0);
	const [major, minor, patch] = [core[0] ?? 0, core[1] ?? 0, core[2] ?? 0];
	switch (m[1]) {
		case ">=":
			return { low: base, high: null, exact: false };
		case "~":
			return { low: base, high: `${major}.${minor + 1}.0`, exact: false };
		case "^": {

			const high = major > 0 ? `${major + 1}.0.0` : minor > 0 ? `0.${minor + 1}.0` : `0.0.${patch + 1}`;
			return { low: base, high, exact: false };
		}
		default:
			return { low: base, high: null, exact: true };
	}
}

export function depRangeSatisfied(version: string, range: string): boolean | null {
	const v = str(version).replace(/^[vV]/, "");
	const raw = str(range);
	if (!v) return null;
	if (!raw || raw === "*" || raw === "x" || raw === "latest" || raw === "next") return true;
	const bounds = depRangeBounds(raw);
	if (!bounds) return null;
	if (compareVersions(v, bounds.low) < 0) return false;
	if (bounds.exact) return compareVersions(v, bounds.low) === 0;
	return bounds.high === null || compareVersions(v, bounds.high) < 0;
}

function depVersion(fromDir: string, name: string): string | null {
	const versionOf = (file: string): string | null => {
		try {
			const raw = JSON.parse(readFileSync(file, "utf8")) as { name?: unknown; version?: unknown };
			if (raw?.name !== name || typeof raw?.version !== "string") return null;
			return raw.version;
		} catch {
			return null;
		}
	};
	try {
		let dir = dirname(createRequire(join(fromDir, "index.mjs")).resolve(name));
		for (;;) {
			const hit = versionOf(join(dir, "package.json"));
			if (hit) return hit;
			const up = dirname(dir);
			if (!up || up === dir) break;
			dir = up;
		}
	} catch {}
	let dir = fromDir;
	for (;;) {
		const hit = versionOf(join(dir, "node_modules", ...name.split("/"), "package.json"));
		if (hit) return hit;
		const up = dirname(dir);
		if (!up || up === dir) return null;
		dir = up;
	}
}

export function isDepAvailable(pluginDir: string, spec: string): boolean {
	const name = depName(spec);
	let present: boolean;
	try {
		createRequire(join(pluginDir, "index.mjs")).resolve(name);
		present = true;
	} catch {
		present = isPlainPackageName(name) && depOnDisk(pluginDir, name);
	}
	if (!present) return false;
	const range = depRange(spec);
	if (!range) return true;
	return depRangeSatisfied(depVersion(pluginDir, name) ?? "", range) !== false;
}

const depInstallLocks = new Map<string, Promise<boolean>>();

function declaredDepNames(pluginDir: string): Set<string> {
	const names = new Set<string>();
	let pkg: Record<string, unknown>;
	try {
		pkg = JSON.parse(readFileSync(join(pluginDir, "package.json"), "utf8")) as Record<string, unknown>;
	} catch {
		return names;
	}
	for (const field of ["dependencies", "optionalDependencies", "devDependencies", "peerDependencies"]) {
		const map = pkg?.[field];
		if (!map || typeof map !== "object" || Array.isArray(map)) continue;
		for (const name of Object.keys(map as Record<string, unknown>)) names.add(name);
	}
	return names;
}

export function installedTopLevelDepSpecs(pluginDir: string): string[] {
	const nm = join(pluginDir, "node_modules");
	const declared = declaredDepNames(pluginDir);
	const specs: string[] = [];
	const push = (name: string) => {
		if (!name || declared.has(name)) return;
		try {
			const pkg = JSON.parse(readFileSync(join(nm, ...name.split("/"), "package.json"), "utf8")) as {
				name?: unknown;
				version?: unknown;
			};
			const version = String(pkg?.version ?? "").trim();
			const realName = String(pkg?.name ?? "").trim();
			if (!version || !realName) return;

			specs.push(realName === name ? `${name}@${version}` : `${name}@npm:${realName}@${version}`);
		} catch {}
	};
	let entries: Dirent[];
	try {
		entries = readdirSync(nm, { withFileTypes: true });
	} catch {
		return [];
	}
	for (const entry of entries) {
		if (!entry.isDirectory() || entry.name.startsWith(".")) continue;
		if (!entry.name.startsWith("@")) {
			push(entry.name);
			continue;
		}
		try {
			for (const sub of readdirSync(join(nm, entry.name), { withFileTypes: true })) {
				if (sub.isDirectory() && !sub.name.startsWith(".")) push(`${entry.name}/${sub.name}`);
			}
		} catch {}
	}
	return specs;
}

export const PLUGIN_DEPS_INSTALL_FLAGS: readonly string[] = ["install", "--no-save", "--no-audit", "--no-fund"];

export function ensurePluginDeps(
	pluginDir: string,
	specs: string[],
	onProgress?: (msg: string) => void,
): Promise<boolean> {
	if (specs.length === 0) return Promise.resolve(true);
	if (specs.every((s) => isDepAvailable(pluginDir, s))) return Promise.resolve(true);

	const lockKey = resolve(pluginDir);
	const previous = depInstallLocks.get(lockKey) ?? Promise.resolve(true);
	let release!: () => void;
	const gate = new Promise<boolean>((resolveGate) => {
		release = () => resolveGate(true);
	});
	const tail = previous.catch(() => true).then(() => gate);
	depInstallLocks.set(lockKey, tail);

	const run = async (): Promise<boolean> => {
		await previous.catch(() => true);
		const missing = specs.filter((s) => !isDepAvailable(pluginDir, s));
		if (missing.length === 0) return true;
		if (!existsSync(join(pluginDir, "package.json"))) {
			try {
				await commitJsonQueued(join(pluginDir, "package.json"), { name: "plugin-runtime-deps", private: true });
			} catch {}
		}

		const missingNames = new Set(missing.map((s) => depName(s)));
		const keep = installedTopLevelDepSpecs(pluginDir).filter((s) => !missingNames.has(depName(s)));
		const installSpecs = [...missing, ...keep];
		onProgress?.(`正在安装依赖：${missing.join(", ")}…（首次约需几分钟）`);

		const runNpmInstall = (extraFlags: string[]) =>
			runProcess({
				cmd: "npm",
				args: [...PLUGIN_DEPS_INSTALL_FLAGS, ...extraFlags, ...installSpecs],
				cwd: pluginDir,
				timeoutMs: DEP_TIMEOUT_MS,
				maxBytes: 64 * 1024,
			});
		let res = await runNpmInstall([]);
		if (res.code !== 0) {
			res = await runNpmInstall(["--ignore-scripts"]);
		}
		if (res.code !== 0) {
			console.error(`[plugin-deps] ${join(pluginDir)} npm install 失败:`, (res.spawnError ?? res.stderr).slice(0, 500));
			return false;
		}
		const stillMissing = specs.filter((s) => !isDepAvailable(pluginDir, s));
		if (stillMissing.length) {

			console.error(`[plugin-deps] 安装完成但仍不满足：${stillMissing.join(", ")}`);
			return false;
		}
		onProgress?.("依赖安装完成");
		return true;
	};

	return run()
		.catch((error) => {
			console.error(`[plugin-deps] ${join(pluginDir)} 依赖补装异常:`, error);
			return false;
		})
		.finally(() => {
			release();
			if (depInstallLocks.get(lockKey) === tail) depInstallLocks.delete(lockKey);
		});
}

export interface WsEntry {
	name: string;
	type: "file" | "dir";
}

export interface WsStat {
	name: string;
	type: "file" | "dir";
	size: number;
	mtime: number;
}

const GLOB_MAX_WALK = 2000;
const GLOB_MAX_RESULTS = 500;

export function globToRegExp(pattern: string): RegExp {
	const src = String(pattern ?? "")
		.trim()
		.replace(/\\/g, "/");
	let re = "";
	for (let i = 0; i < src.length; i++) {
		const c = src[i];
		if (c === "*") {
			if (src[i + 1] === "*") {
				if (src[i + 2] === "/") {
					re += "(?:.*/)?";
					i += 2;
				} else {
					re += ".*";
					i += 1;
				}
			} else {
				re += "[^/]*";
			}
		} else if (c === "?") {
			re += "[^/]";
		} else {
			re += c.replace(/[.+^${}()|[\]\\]/, (m) => `\\${m}`);
		}
	}
	return new RegExp(`^${re}$`);
}

export class WorkspaceFS {
	constructor(private readonly root: () => string) {}

	private abs(rel: unknown): string {
		const rootDir = resolve(this.root());
		const raw = typeof rel === "string" ? rel : "";
		if (!isInsideRoots(raw, [rootDir], rootDir)) throw new Error(`路径越界：${raw}`);
		return resolve(rootDir, raw);
	}

	async list(relDir = ""): Promise<WsEntry[]> {
		try {
			const dirents = await fspReaddir(this.abs(relDir), { withFileTypes: true });
			return dirents
				.slice(0, 2000)
				.map((d) => ({ name: d.name, type: d.isDirectory() ? ("dir" as const) : ("file" as const) }));
		} catch (err) {
			throw new Error(`读取目录失败：${(err as Error).message}`);
		}
	}

	async read(relPath: string): Promise<Buffer> {
		return fspReadFile(this.abs(relPath));
	}

	async readText(relPath: string, maxBytes = 512 * 1024): Promise<string> {
		const buf = await this.read(relPath);
		return buf.subarray(0, maxBytes).toString("utf8");
	}

	async write(relPath: string, data: string | Uint8Array): Promise<void> {
		const target = this.abs(relPath);
		await fspMkdir(dirname(target), { recursive: true });
		await fspWriteFile(target, data);
	}

	async append(relPath: string, data: string | Uint8Array): Promise<void> {
		const target = this.abs(relPath);
		await fspMkdir(dirname(target), { recursive: true });
		await fspAppendFile(target, data);
	}

	async mkdir(relDir: string): Promise<void> {
		await fspMkdir(this.abs(relDir), { recursive: true });
	}

	async stat(relPath: string): Promise<WsStat> {
		const target = this.abs(relPath);
		const st = await fspStat(target);
		const base =
			target
				.replace(/[/\\]+$/, "")
				.split("/")
				.pop() ?? String(relPath);
		return {
			name: base,
			type: st.isDirectory() ? "dir" : "file",
			size: st.isDirectory() ? 0 : st.size,
			mtime: Number(st.mtimeMs) || 0,
		};
	}

	async glob(pattern: string, relDir = ""): Promise<string[]> {
		const pat = String(pattern ?? "")
			.trim()
			.replace(/\\/g, "/");
		if (!pat) throw new Error("glob: pattern 为空");
		const re = globToRegExp(pat);
		const base = this.abs(relDir);
		const out: string[] = [];
		const stack: string[] = [base];
		let walked = 0;
		while (stack.length && walked < GLOB_MAX_WALK && out.length < GLOB_MAX_RESULTS) {
			const dir = stack.pop()!;
			let ents;
			try {
				ents = await fspReaddir(dir, { withFileTypes: true });
			} catch {
				continue;
			}
			for (const e of ents) {
				if (walked++ >= GLOB_MAX_WALK || out.length >= GLOB_MAX_RESULTS) break;
				const abs = join(dir, e.name);
				const rel = relative(base, abs).replace(/\\/g, "/");
				if (e.isDirectory()) {

					if (e.isSymbolicLink() && !isInsideRoots(abs, [resolve(this.root())])) continue;
					if (re.test(rel) || re.test(`${rel}/`)) out.push(rel);
					stack.push(abs);
				} else if (re.test(rel)) {
					out.push(rel);
				}
			}
		}
		return out;
	}

	async remove(relPath: string): Promise<void> {
		await fspRm(this.abs(relPath), { recursive: true, force: false });
	}
}
