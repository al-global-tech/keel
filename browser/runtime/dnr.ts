import { readFile, stat } from "node:fs/promises";
import { join, resolve } from "node:path";
import type { Session } from "electron";

const MAX_RULES_PER_EXTENSION = 30_000;
const MAX_RULES_TOTAL = 100_000;
const MAX_REGEX_LENGTH = 512;
const MIN_TOKEN_LENGTH = 3;

export interface RuleRequest {
	url: string;

	type: string;

	initiator?: string;
}

export interface NetworkRule {
	id: number;
	priority: number;
	allow: boolean;

	allowUrl: (url: string) => boolean;

	token?: string;
	test: (url: string, request: RuleRequest) => boolean;
}

const object = (value: unknown): Record<string, unknown> =>
	value && typeof value === "object" && !Array.isArray(value) ? (value as Record<string, unknown>) : {};

const strings = (value: unknown): string[] =>
	Array.isArray(value) ? value.filter((item): item is string => typeof item === "string") : [];

export function resourceTypeOf(raw: string): string {
	switch (raw) {
		case "mainFrame":
			return "main_frame";
		case "subFrame":
			return "sub_frame";
		case "stylesheet":
			return "stylesheet";
		case "script":
			return "script";
		case "image":
			return "image";
		case "font":
			return "font";
		case "object":
			return "object";
		case "xhr":
			return "xmlhttprequest";
		case "ping":
			return "ping";
		case "cspReport":
			return "csp_report";
		case "media":
			return "media";
		case "webSocket":
			return "websocket";
		default:
			return "other";
	}
}

export function hostFromUrl(url: string): string {
	try {
		return new URL(url).hostname.toLowerCase();
	} catch {
		return "";
	}
}

export function domainMatches(host: string, domain: string): boolean {
	const target = host.toLowerCase();
	const pattern = domain.toLowerCase().replace(/^\./, "");
	if (!pattern) return false;
	return target === pattern || target.endsWith(`.${pattern}`);
}

export function hostPermissionMatcher(patterns: string[]): (url: string) => boolean {
	const parsed = patterns.map((pattern) => {
		const raw = pattern.trim();
		if (!raw) return null;
		if (raw === "<all_urls>") return { all: true, scheme: "", host: "" };
		const match = /^(\*|https?|wss?|file|ftp):\/\/([^/]*)(\/.*)?$/i.exec(raw);
		if (!match) return null;
		return { all: false, scheme: match[1].toLowerCase(), host: match[2].toLowerCase() };
	});
	const usable = parsed.filter((item): item is { all: boolean; scheme: string; host: string } => item !== null);
	if (!usable.length) return () => false;
	return (url: string) => {
		let target: URL;
		try {
			target = new URL(url);
		} catch {
			return false;
		}
		const scheme = target.protocol.replace(/:$/, "").toLowerCase();
		const host = target.hostname.toLowerCase();
		return usable.some((rule) => {
			if (rule.all) return ["http", "https", "ws", "wss", "ftp", "file"].includes(scheme);
			if (rule.scheme === "*") {
				if (!["http", "https", "ws", "wss"].includes(scheme)) return false;
			} else if (rule.scheme !== scheme) {
				return false;
			}
			if (rule.host === "*") return true;
			if (rule.host.startsWith("*.")) return host === rule.host.slice(2) || host.endsWith(rule.host.slice(1));
			return host === rule.host;
		});
	};
}

const REGEX_SPECIAL = new Set(["\\", "^", "$", ".", "|", "?", "*", "+", "(", ")", "[", "]", "{", "}", "/"]);

export function literalToken(filter: string): string | undefined {
	let best = "";
	let current = "";
	for (const char of filter) {
		if (/[a-zA-Z0-9]/.test(char) || (current && ".-_%".includes(char))) {
			current += char;
			if (current.length > best.length) best = current;
		} else {
			current = "";
		}
	}
	return best.length >= MIN_TOKEN_LENGTH ? best.toLowerCase() : undefined;
}

export function urlFilterToRegExp(filter: string, caseSensitive = false): RegExp | null {
	if (!filter) return null;
	let source = "";
	let index = 0;
	if (filter.startsWith("||")) {

		source += "^[a-z][a-z0-9+.-]*:\\/\\/(?:[^/?#]*\\.)?";
		index = 2;
	} else if (filter.startsWith("|")) {
		source += "^";
		index = 1;
	}
	let end = filter.length;
	let anchoredEnd = false;
	if (filter.endsWith("|") && end > index) {
		end -= 1;
		anchoredEnd = true;
	}
	for (; index < end; index += 1) {
		const char = filter[index];
		if (char === "*") {
			source += ".*";
			continue;
		}
		if (char === "^") {
			source += "(?:[^a-zA-Z0-9_\\-.%]|$)";
			continue;
		}
		source += REGEX_SPECIAL.has(char) ? `\\${char}` : char;
	}
	if (anchoredEnd) source += "$";
	try {
		return new RegExp(source, caseSensitive ? "" : "i");
	} catch {
		return null;
	}
}

export function safeRegex(pattern: string, caseSensitive = false): RegExp | null {
	if (!pattern || pattern.length > MAX_REGEX_LENGTH) return null;
	if (/\\[1-9]|\(\?</.test(pattern)) return null;
	try {
		return new RegExp(pattern, caseSensitive ? "" : "i");
	} catch {
		return null;
	}
}

export interface CompileContext {
	allowUrl: (url: string) => boolean;

	source: string;
	startId?: number;
}

export function compileRuleset(raw: unknown, context: CompileContext): NetworkRule[] {
	const rules: NetworkRule[] = [];
	if (!Array.isArray(raw)) return rules;
	let id = context.startId ?? 0;
	for (const entry of raw) {
		if (rules.length >= MAX_RULES_PER_EXTENSION) break;
		const rule = object(entry);
		const condition = object(rule.condition);
		const action = object(rule.action);
		const actionType = typeof action.type === "string" ? action.type : "";
		if (actionType !== "block" && actionType !== "allow") continue;
		const urlFilter = typeof condition.urlFilter === "string" ? condition.urlFilter : "";
		const regexFilter = typeof condition.regexFilter === "string" ? condition.regexFilter : "";
		if (!urlFilter && !regexFilter) continue;
		const caseSensitive = condition.isUrlFilterCaseSensitive === true;
		const matcher = urlFilter ? urlFilterToRegExp(urlFilter, caseSensitive) : safeRegex(regexFilter, caseSensitive);
		if (!matcher) continue;
		const included = new Set(strings(condition.resourceTypes));
		const excluded = new Set(strings(condition.excludedResourceTypes));
		const domains = strings(condition.domains);
		const excludedDomains = strings(condition.excludedDomains);
		const requestDomains = strings(condition.requestDomains);
		const excludedRequestDomains = strings(condition.excludedRequestDomains);
		const initiatorDomains = strings(condition.initiatorDomains);
		const excludedInitiatorDomains = strings(condition.excludedInitiatorDomains);
		const priority = typeof rule.priority === "number" && Number.isFinite(rule.priority) ? rule.priority : 1;
		const token = urlFilter ? literalToken(urlFilter) : undefined;
		rules.push({
			id: id++,
			priority,
			allow: actionType === "allow",
			allowUrl: context.allowUrl,
			...(token ? { token } : {}),
			test: (url, request) => {
				if (!context.allowUrl(url)) return false;
				const type = resourceTypeOf(request.type);
				if (included.size && !included.has(type)) return false;
				if (excluded.size && excluded.has(type)) return false;
				const requestHost = hostFromUrl(url);
				if (requestDomains.length && !requestDomains.some((domain) => domainMatches(requestHost, domain))) return false;
				if (excludedRequestDomains.some((domain) => domainMatches(requestHost, domain))) return false;
				const initiatorHost = request.initiator ? hostFromUrl(request.initiator) : "";
				if (domains.length && !(initiatorHost && domains.some((domain) => domainMatches(initiatorHost, domain))))
					return false;
				if (initiatorHost && excludedDomains.some((domain) => domainMatches(initiatorHost, domain))) return false;
				if (
					initiatorDomains.length &&
					!(initiatorHost && initiatorDomains.some((domain) => domainMatches(initiatorHost, domain)))
				)
					return false;
				if (initiatorHost && excludedInitiatorDomains.some((domain) => domainMatches(initiatorHost, domain)))
					return false;
				return matcher.test(url);
			},
		});
	}
	return rules;
}

export class DeclarativeNetworkRules {
	private rules: NetworkRule[] = [];
	private started = false;

	constructor(private readonly session: Session) {}
	get size(): number {
		return this.rules.length;
	}

	start(): void {
		if (this.started) return;
		this.started = true;
		this.session.webRequest.onBeforeRequest({ urls: ["<all_urls>"] }, (details, callback) => {
			callback({ cancel: this.isBlocked(details) });
		});
	}

	setRules(rules: NetworkRule[]): void {
		this.rules = rules.slice(0, MAX_RULES_TOTAL);
	}

	isBlocked(details: { url: string; resourceType?: string; referrer?: string; initiatorOrigin?: string }): boolean {
		if (!this.rules.length) return false;
		const url = details.url;

		if (url.startsWith("file:") || url.startsWith("chrome-extension:") || url.startsWith("devtools:")) return false;
		const target = url.split("#")[0];
		const lower = target.toLowerCase();
		const initiator = details.initiatorOrigin || details.referrer;
		const request: RuleRequest = {
			url: target,
			type: details.resourceType ?? "other",
			...(initiator ? { initiator } : {}),
		};
		let winner: NetworkRule | undefined;
		for (const rule of this.rules) {
			if (rule.token && !lower.includes(rule.token)) continue;
			let matched = false;
			try {
				matched = rule.test(target, request);
			} catch {
				matched = false;
			}
			if (!matched) continue;
			if (!winner || rule.priority > winner.priority) winner = rule;
			else if (rule.priority === winner.priority && rule.allow && !winner.allow) winner = rule;
		}
		return winner ? !winner.allow : false;
	}
}

interface RuleResource {
	id?: string;
	enabled?: boolean;
	path?: string;
}

export async function collectExtensionRules(extensions: Electron.Extension[]): Promise<NetworkRule[]> {
	const all: NetworkRule[] = [];
	for (const extension of extensions) {
		if (all.length >= MAX_RULES_TOTAL) break;
		const manifest = object(extension.manifest);
		const permissions = [...strings(manifest.permissions), ...strings(manifest.host_permissions)];
		if (!permissions.includes("declarativeNetRequest") && !permissions.includes("declarativeNetRequestWithHostAccess"))
			continue;
		const hostPermissions = [...strings(manifest.host_permissions), ...strings(manifest.optional_host_permissions)];

		for (const permission of strings(manifest.permissions)) {
			if (permission === "<all_urls>" || permission.includes("://")) hostPermissions.push(permission);
		}
		const allowUrl = hostPermissionMatcher(hostPermissions);
		const resources = manifest.declarative_net_request
			? object(manifest.declarative_net_request).rule_resources
			: undefined;
		if (!Array.isArray(resources)) continue;
		for (const entry of resources) {
			if (all.length >= MAX_RULES_TOTAL) break;
			const resource = object(entry) as RuleResource;
			if (resource.enabled === false) continue;
			if (typeof resource.path !== "string" || !resource.path) continue;
			const file = resolve(join(extension.path, resource.path));
			if (!file.startsWith(resolve(extension.path))) continue;
			let raw: unknown;
			try {
				const info = await stat(file);
				if (!info.isFile() || info.size > 32 * 1024 * 1024) continue;
				raw = JSON.parse(await readFile(file, "utf8"));
			} catch {
				continue;
			}
			all.push(...compileRuleset(raw, { allowUrl, source: `${extension.name}/${resource.id ?? resource.path}` }));
		}
	}
	return all;
}
