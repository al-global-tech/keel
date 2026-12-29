import type { Bookmark } from "../storage/index.js";
import { isWebUrl } from "./urls.js";

export const BOOKMARK_FILE_MAX_BYTES = 8 * 1024 * 1024;

export const BOOKMARK_MAX_NODES = 20000;

const MAX_DEPTH = 30;

const MAX_NAME = 512;

export interface ParsedBookmarks {
	nodes: Bookmark[];

	skipped: number;
}

export interface BookmarkMergeResult {
	children: Bookmark[];

	imported: number;

	duplicate: number;

	skipped: number;
}

interface ParseState {
	count: number;
	skipped: number;
}

const NAMED_ENTITIES: Record<string, string> = {
	amp: "&",
	lt: "<",
	gt: ">",
	quot: '"',
	apos: "'",
	nbsp: "\u00a0",
};
const CLOSING_TAG = { a: /<\/a\s*>/i, h3: /<\/h3\s*>/i };

export function decodeEntities(value: string): string {
	if (!value.includes("&")) return value;
	return value.replace(/&(#\d{1,7}|#[xX][0-9a-fA-F]{1,6}|[a-zA-Z]{2,8});/g, (match, body: string) => {
		if (body[0] !== "#") return NAMED_ENTITIES[body.toLowerCase()] ?? match;
		const hex = body[1] === "x" || body[1] === "X";
		const code = hex ? Number.parseInt(body.slice(2), 16) : Number(body.slice(1));
		if (!Number.isInteger(code) || code <= 0 || code > 0x10ffff) return match;
		return String.fromCodePoint(code);
	});
}

function clean(value: string): string {
	return decodeEntities(value).replace(/\s+/g, " ").trim().slice(0, MAX_NAME);
}

function attribute(attrs: string, name: string): string {
	const found = new RegExp(`(?:^|\\s)${name}\\s*=\\s*(?:"([^"]*)"|'([^']*)'|([^\\s"'>]+))`, "i").exec(attrs);
	return decodeEntities(found ? (found[1] ?? found[2] ?? found[3] ?? "") : "");
}

function usableUrl(value: string): string {
	const url = value.trim();
	return isWebUrl(url) ? url : "";
}

function urlKey(url: string): string {
	return url.trim().replace(/\/+$/, "");
}

function readBody(html: string, from: number, tag: "a" | "h3"): { text: string; end: number } {
	const rest = html.slice(from);
	const found = CLOSING_TAG[tag].exec(rest);
	if (!found) return { text: rest, end: html.length };
	return { text: rest.slice(0, found.index), end: from + found.index + found[0].length };
}

export function parseNetscapeBookmarks(html: string): ParsedBookmarks {
	const state: ParseState = { count: 0, skipped: 0 };
	const nodes: Bookmark[] = [];
	const stack: Bookmark[][] = [nodes];
	let pending: Bookmark | undefined;
	const tag = /<(\/?)(dl|h3|a)\b([^>]*)>/gi;
	let match: RegExpExecArray | null;
	while ((match = tag.exec(html))) {
		const closing = match[1] === "/";
		const name = match[2].toLowerCase();
		if (name === "dl") {
			if (closing) {
				if (stack.length > 1) stack.pop();
				pending = undefined;
				continue;
			}
			const container = stack[stack.length - 1];
			const folder = pending;
			pending = undefined;
			if (folder && stack.length < MAX_DEPTH) {
				container.push(folder);
				stack.push(folder.children ?? []);
			} else if (folder) stack.push([]);

			else stack.push(container);
			continue;
		}
		if (name === "h3") {
			if (closing) continue;
			const body = readBody(html, tag.lastIndex, "h3");
			tag.lastIndex = body.end;
			pending = { name: clean(body.text), type: "folder", children: [] };
			continue;
		}
		if (closing) continue;
		const url = usableUrl(attribute(match[3], "href"));
		const body = readBody(html, tag.lastIndex, "a");
		tag.lastIndex = body.end;
		const title = clean(body.text);
		if (!url || state.count >= BOOKMARK_MAX_NODES) {
			state.skipped += 1;
			continue;
		}
		state.count += 1;
		stack[stack.length - 1].push({ name: title || url, type: "link", url });
	}
	return { nodes: prune(nodes), skipped: state.skipped };
}

function field(value: unknown): string {
	return typeof value === "string" ? value : "";
}

function pushJsonNode(value: unknown, out: Bookmark[], state: ParseState, depth: number): void {
	if (!value || typeof value !== "object" || Array.isArray(value) || depth > MAX_DEPTH) {
		state.skipped += 1;
		return;
	}
	const raw = value as Record<string, unknown>;
	const name = clean(field(raw.name) || field(raw.title));
	if (Array.isArray(raw.children)) {
		const children: Bookmark[] = [];
		for (const child of raw.children) pushJsonNode(child, children, state, depth + 1);
		out.push({ name, type: "folder", children });
		return;
	}
	const url = usableUrl(field(raw.url) || field(raw.uri));
	if (!url || state.count >= BOOKMARK_MAX_NODES) {
		state.skipped += 1;
		return;
	}
	state.count += 1;
	out.push({ name: name || url, type: "link", url });
}

export function parseJsonBookmarks(value: unknown): ParsedBookmarks {
	const state: ParseState = { count: 0, skipped: 0 };
	const nodes: Bookmark[] = [];
	const roots: unknown[] = Array.isArray(value)
		? value
		: value && typeof value === "object" && (value as Record<string, unknown>).roots
			? Object.values((value as { roots: Record<string, unknown> }).roots)
			: value && typeof value === "object" && Array.isArray((value as Record<string, unknown>).children)
				? (value as { children: unknown[] }).children
				: [value];
	for (const root of roots) pushJsonNode(root, nodes, state, 0);
	return { nodes: prune(nodes), skipped: state.skipped };
}

export function parseBookmarks(text: string): ParsedBookmarks {
	const body = text.charCodeAt(0) === 0xfeff ? text.slice(1) : text;
	if (!/^\s*[[{]/.test(body)) return parseNetscapeBookmarks(body);
	let value: unknown;
	try {
		value = JSON.parse(body);
	} catch {
		throw new Error("That file is not valid JSON");
	}
	return parseJsonBookmarks(value);
}

function prune(nodes: Bookmark[]): Bookmark[] {
	const out: Bookmark[] = [];
	for (const node of nodes) {
		if (node.type === "folder") {
			const children = prune(node.children ?? []);
			if (children.length) out.push({ name: node.name, type: "folder", children });
			continue;
		}
		const url = usableUrl(node.url ?? "");
		if (url) out.push({ name: node.name || url, type: "link", url });
	}
	return out;
}

export function mergeBookmarks(
	existing: Bookmark[],
	incoming: Bookmark[],
	options: { folderName?: string } = {},
): BookmarkMergeResult {
	const seen = new Set<string>();
	const remember = (nodes: Bookmark[]): void => {
		for (const node of nodes) {
			if (node.type === "folder") remember(node.children ?? []);
			else if (node.url) seen.add(urlKey(node.url));
		}
	};
	remember(existing);
	let imported = 0;
	let duplicate = 0;
	let skipped = 0;
	const take = (nodes: Bookmark[]): Bookmark[] => {
		const out: Bookmark[] = [];
		for (const node of nodes) {
			if (node.type === "folder") {
				const children = take(node.children ?? []);
				if (children.length) out.push({ name: node.name, type: "folder", children });
				continue;
			}
			const url = usableUrl(node.url ?? "");
			if (!url) {
				skipped += 1;
				continue;
			}
			const key = urlKey(url);
			if (seen.has(key)) {
				duplicate += 1;
				continue;
			}
			seen.add(key);
			imported += 1;
			out.push({ name: node.name || url, type: "link", url });
		}
		return out;
	};
	const added = take(incoming);
	const children = existing.slice();
	if (!added.length) return { children, imported: 0, duplicate, skipped };
	const folderName = options.folderName?.trim();
	if (children.length && folderName) children.push({ name: folderName, type: "folder", children: added });
	else children.push(...added);
	return { children, imported, duplicate, skipped };
}
