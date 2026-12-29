import { readTextQuote } from "../../shared/text-quote.js";
import { pageCitation } from "./browser-control";
import type { DraftAttachment } from "./composer-draft";
import { en, interpolate, isZhLocale, zh } from "./i18n";
import { randomUuid } from "./uuid";

function tr(key: keyof typeof zh, vars?: Record<string, string | number>): string {
	const lang = typeof document !== "undefined" ? document.documentElement.lang : "zh";
	return interpolate((isZhLocale(lang) ? zh : en)[key] ?? zh[key], vars);
}

export const BROWSER_QUOTE_MAX_CHARS = 6000;

export const BROWSER_REFERENCE_TITLE_MAX_CHARS = 10;

export interface BrowserReferenceInput {
	title?: string;
	url?: string;

	tabId?: string;

	text?: string;
}

function usableUrl(url: string): string {
	return /^https?:\/\//i.test(url) ? url : "";
}

function cleanTitle(title: string, url: string): string {
	const value = title.replace(/\s+/g, " ").trim();
	return value && value !== url ? value : "";
}

export function shortenReferenceTitle(title: string, maxChars = BROWSER_REFERENCE_TITLE_MAX_CHARS): string {
	const value = String(title ?? "").trim();
	if (maxChars <= 0 || value.length <= maxChars) return value;
	const cut = value.slice(0, maxChars).replace(/[\s,;:，。；：、·-]+$/, "");
	return `${cut}…`;
}

export function cleanSelectedText(text: string, maxChars = BROWSER_QUOTE_MAX_CHARS): string {
	const lines = String(text ?? "")
		.replace(/\r\n?/g, "\n")
		.split("\n")
		.map((line) => line.replace(/\s+$/, ""));
	while (lines.length && !lines[0]) lines.shift();
	while (lines.length && !lines[lines.length - 1]) lines.pop();
	if (!lines.length) return "";
	let body = lines.join("\n");
	if (maxChars > 0 && body.length > maxChars) {
		body = body.slice(0, maxChars);
		const lastBreak = body.lastIndexOf("\n");
		if (lastBreak > 0) body = body.slice(0, lastBreak);
		body = body + tr("browserRefTruncated");
	}
	return body;
}

export function browserReferenceAttachments(input: BrowserReferenceInput): DraftAttachment[] {
	const url = usableUrl(String(input.url ?? "").trim());
	if (!url) return [];
	const title = shortenReferenceTitle(cleanTitle(String(input.title ?? ""), url));
	const page = pageCitation({
		origin: url,
		...(title ? { title } : {}),
		...(input.tabId ? { tabId: input.tabId } : {}),
	});
	const text = cleanSelectedText(input.text ?? "");
	if (!text) return [page];
	const quote = readTextQuote({
		text,
		messageId: `page:${input.tabId || url}`,
		role: "page",
	});
	if (!quote) return [page];
	return [page, { path: "", name: title || shortenReferenceTitle(url), mode: "quote", quote, key: randomUuid() }];
}
