export type PageScriptRunAt = "document-start" | "dom-ready";
export type PageScriptWorld = "main" | "isolated";
export type PageScriptSource = "agent" | "user";

export interface PageScript {
	id: string;

	name: string;

	matches: string[];
	code: string;
	css: string;
	runAt: PageScriptRunAt;
	world: PageScriptWorld;

	spa: boolean;
	enabled: boolean;

	persistent: boolean;
	createdBy: PageScriptSource;
	createdAt: string;
	updatedAt: string;
}

export const PAGE_SCRIPT_REGISTRY = "__piPageScripts";
const SEEN_REGISTRY = "__piPageScriptsSeen";

const object = (value: unknown): value is Record<string, unknown> =>
	!!value && typeof value === "object" && !Array.isArray(value);

const text = (value: unknown, fallback = ""): string => (typeof value === "string" ? value : fallback);

function runAt(value: unknown, fallback: PageScriptRunAt): PageScriptRunAt {
	return value === "document-start" || value === "dom-ready" ? value : fallback;
}

function world(value: unknown, fallback: PageScriptWorld): PageScriptWorld {
	return value === "main" || value === "isolated" ? value : fallback;
}

function matches(value: unknown, fallback: string[]): string[] {
	if (value === undefined) return [...fallback];
	if (typeof value === "string") return value.trim() ? [value.trim()] : [];
	if (!Array.isArray(value)) return [...fallback];
	return value
		.filter((item): item is string => typeof item === "string" && item.trim().length > 0)
		.map((s) => s.trim());
}

function source(value: unknown, fallback: PageScriptSource): PageScriptSource {
	return value === "user" || value === "agent" ? value : fallback;
}

export function normalizePageScript(value: unknown, base?: PageScript): PageScript {
	if (!object(value)) throw new Error("Invalid page script payload");
	const now = new Date().toISOString();
	const code = text(value.code, base?.code ?? "");
	const css = text(value.css, base?.css ?? "");
	if (!code.trim() && !css.trim() && !base) throw new Error("A page script needs `code` or `css`");
	const name = (text(value.name, base?.name ?? "") || code.slice(0, 40) || "script").trim();
	if (!name) throw new Error("A page script needs a name");
	return {
		id: text(value.id, base?.id ?? "") || `s-${Math.random().toString(36).slice(2, 10)}`,
		name,
		matches: matches(value.matches, base?.matches ?? []),
		code,
		css,
		runAt: runAt(value.runAt, base?.runAt ?? "dom-ready"),
		world: world(value.world, base?.world ?? "main"),
		spa: typeof value.spa === "boolean" ? value.spa : (base?.spa ?? false),
		enabled: typeof value.enabled === "boolean" ? value.enabled : (base?.enabled ?? true),
		persistent: typeof value.persistent === "boolean" ? value.persistent : (base?.persistent ?? false),
		createdBy: source(value.createdBy, base?.createdBy ?? "agent"),
		createdAt: text(value.createdAt, base?.createdAt ?? now),
		updatedAt: now,
	};
}

export function readPageScripts(value: unknown): PageScript[] {
	const list = Array.isArray(value)
		? value
		: object(value) && Array.isArray((value as { scripts?: unknown }).scripts)
			? ((value as { scripts: unknown[] }).scripts ?? [])
			: [];
	const scripts: PageScript[] = [];
	for (const item of list) {
		try {
			scripts.push({ ...normalizePageScript(item), persistent: true });
		} catch {}
	}
	return scripts;
}

const escapeRegExp = (value: string): string => value.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

const globCache = new Map<string, RegExp | null>();

function glob(pattern: string): RegExp | null {
	if (globCache.has(pattern)) return globCache.get(pattern) ?? null;
	let compiled: RegExp | null = null;
	try {
		compiled = new RegExp(`^${escapeRegExp(pattern).replace(/\\\*/g, ".*")}$`, "i");
	} catch {
		compiled = null;
	}
	globCache.set(pattern, compiled);
	return compiled;
}

const regexCache = new Map<string, RegExp | null>();

function userRegExp(source: string): RegExp | null {
	if (regexCache.has(source)) return regexCache.get(source) ?? null;
	let compiled: RegExp | null = null;
	try {
		compiled = new RegExp(source, "i");
	} catch {
		compiled = null;
	}
	regexCache.set(source, compiled);
	return compiled;
}

export function isScriptableUrl(url: string): boolean {
	try {
		const parsed = new URL(url);
		return parsed.protocol === "http:" || parsed.protocol === "https:";
	} catch {
		return false;
	}
}

export function matchPageScript(script: Pick<PageScript, "matches">, url: string): boolean {
	if (!isScriptableUrl(url)) return false;
	let parsed: URL;
	try {
		parsed = new URL(url);
	} catch {
		return false;
	}
	const patterns = script.matches.map((item) => item.trim()).filter(Boolean);
	if (!patterns.length) return true;
	const candidates = [parsed.href, parsed.host, parsed.hostname, `${parsed.host}${parsed.pathname}`];
	return patterns.some((pattern) => {
		if (pattern === "*" || pattern === "<all_urls>") return true;
		if (pattern.startsWith("re:")) {
			const re = userRegExp(pattern.slice(3));
			return re ? re.test(parsed.href) : false;
		}
		const compiled = glob(pattern);
		return compiled ? candidates.some((candidate) => compiled.test(candidate)) : false;
	});
}

export function scriptSourceName(script: Pick<PageScript, "name">): string {
	const safe = script.name.replace(/[^\w.-]+/g, "_").replace(/^_+|_+$/g, "");
	return (safe || "script").slice(0, 60);
}

export function buildInjectionCode(script: PageScript, token: string): string {
	return [
		"(function () {",
		`  var ID = ${JSON.stringify(script.id)};`,
		`  var TOKEN = ${JSON.stringify(token)};`,
		`  var SPA = ${script.spa ? "true" : "false"};`,
		`  var NAME = ${JSON.stringify(scriptSourceName(script))};`,
		`  var reg = window.${PAGE_SCRIPT_REGISTRY} || (window.${PAGE_SCRIPT_REGISTRY} = Object.create(null));`,
		`  var seenDocs = window.${SEEN_REGISTRY} || (window.${SEEN_REGISTRY} = new WeakMap());`,
		"  var marks = seenDocs.get(document);",
		"  if (!marks) { marks = Object.create(null); seenDocs.set(document, marks); }",
		"  if (marks[ID] === TOKEN) return { ok: true, reused: true };",
		"  marks[ID] = TOKEN;",
		"  function run() {",
		"    return (function () {",
		script.code,
		"    }).call(window);",
		"  }",
		"  var prev = reg[ID];",
		"  if (prev && typeof prev.cleanup === 'function') { try { prev.cleanup(); } catch (__e) {} }",
		"  try {",
		"    var cleanup = run();",
		"    reg[ID] = {",
		"      name: NAME,",
		"      cleanup: typeof cleanup === 'function' ? cleanup : null,",
		"      rerun: SPA ? run : null,",
		"      error: null",
		"    };",
		"  } catch (error) {",
		"    reg[ID] = { name: NAME, cleanup: null, rerun: null, error: String((error && error.stack) || error) };",
		"    if (window.console) console.error('[pi:script:' + NAME + ']', error);",
		"    throw error;",
		"  }",
		"  if (SPA) {",
		"    var watch = reg.__spa;",
		"    if (!watch) watch = reg.__spa = { href: location.href, ids: Object.create(null), timer: 0 };",
		"    watch.ids[ID] = true;",
		"    if (!watch.timer && typeof setInterval === 'function') {",
		"      watch.timer = setInterval(function () {",
		"        if (location.href === watch.href) return;",
		"        watch.href = location.href;",
		"        for (var key in watch.ids) {",
		"          var entry = reg[key];",
		"          if (entry && typeof entry.rerun === 'function') {",
		"            try { entry.rerun(); } catch (error) { if (window.console) console.error('[pi:script:' + key + ']', error); }",
		"          }",
		"        }",
		"      }, 400);",
		"    }",
		"  }",
		"  return { ok: true };",
		"})();",
		`//# sourceURL=pi-script://${script.id}/${scriptSourceName(script)}.js`,
	].join("\n");
}

export function buildCleanupCode(ids: string[]): string {
	return [
		"(function () {",
		`  var reg = window.${PAGE_SCRIPT_REGISTRY};`,
		"  if (!reg) return { cleaned: [] };",
		`  var ids = ${JSON.stringify(ids)};`,
		"  var cleaned = [];",
		"  for (var i = 0; i < ids.length; i += 1) {",
		"    var id = ids[i];",
		"    var entry = reg[id];",
		"    if (!entry) continue;",
		"    try {",
		"      if (typeof entry.cleanup === 'function') { entry.cleanup(); cleaned.push(id); }",
		"    } catch (error) {",
		"      if (window.console) console.error('[pi:script:' + id + '] cleanup failed', error);",
		"    }",
		"    if (reg.__spa && reg.__spa.ids) delete reg.__spa.ids[id];",
		"    delete reg[id];",
		"  }",
		"  return { cleaned: cleaned };",
		"})();",
	].join("\n");
}

export interface ScriptRunIssue {
	scriptId: string;
	tabId: string;
	error: string;
}

export interface ScriptRunReport {
	applied: Array<{ scriptId: string; tabId: string; url: string }>;
	skipped: Array<{ scriptId: string; tabId: string; reason: string }>;
	errors: ScriptRunIssue[];
}

export function emptyReport(): ScriptRunReport {
	return { applied: [], skipped: [], errors: [] };
}
