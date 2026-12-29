export const TRANSLATE_ENGINES = ["tencent", "google"] as const;
export type TranslateEngine = (typeof TRANSLATE_ENGINES)[number];

export const TRANSLATE_TARGETS = [
	"zh-CN",
	"zh-TW",
	"en",
	"ja",
	"ko",
	"fr",
	"de",
	"es",
	"ru",
	"pt",
	"it",
	"tr",
] as const;
export type TranslateTarget = (typeof TRANSLATE_TARGETS)[number];

export const DEFAULT_TRANSLATE_ENGINE: TranslateEngine = "tencent";
export const DEFAULT_TRANSLATE_TARGET: TranslateTarget = "zh-CN";

export const MAX_TEXTS = 120;
export const MAX_TEXT_CHARS = 12_000;
export const MAX_TOTAL_CHARS = 24_000;

const TENCENT_API_URL = "https://transmart.qq.com/api/imt";
const GOOGLE_API_URL = "https://translate.googleapis.com/translate_a/single";

const TENCENT_CLIENT_KEY = "browser-chrome-124.0.0-Windows-10-0000000000000000000000000000000";

export const TENCENT_MAX_CHARS = 5_000;

const CONCURRENCY = 3;

const TENCENT_LANG: Record<TranslateTarget, string> = {
	"zh-CN": "zh",
	"zh-TW": "zh-TW",
	en: "en",
	ja: "ja",
	ko: "ko",
	fr: "fr",
	de: "de",
	es: "es",
	ru: "ru",
	pt: "pt",
	it: "it",
	tr: "tr",
};

export interface TranslateRequest {
	texts: string[];
	engine: TranslateEngine;
	target: TranslateTarget;
}

export interface TranslateBridgeRequest {
	texts: string[];
	target: TranslateTarget;
}

const LEGACY_ENGINES: Record<string, TranslateEngine> = { edge: DEFAULT_TRANSLATE_ENGINE };

export function normalizeTranslateEngine(value: unknown): TranslateEngine {
	const raw = String(value ?? "");
	if ((TRANSLATE_ENGINES as readonly string[]).includes(raw)) return raw as TranslateEngine;
	return LEGACY_ENGINES[raw] ?? DEFAULT_TRANSLATE_ENGINE;
}

export function normalizeTranslateTarget(value: unknown): TranslateTarget {
	return (TRANSLATE_TARGETS as readonly string[]).includes(String(value))
		? (value as TranslateTarget)
		: DEFAULT_TRANSLATE_TARGET;
}

export function parseTranslateBridgeRequest(value: unknown, fallbackTarget: TranslateTarget): TranslateBridgeRequest {
	if (!value || typeof value !== "object" || Array.isArray(value)) throw new Error("Invalid translation request");
	const input = value as Record<string, unknown>;
	if (!Array.isArray(input.texts) || !input.texts.length || input.texts.length > MAX_TEXTS)
		throw new Error(`texts must be 1-${MAX_TEXTS} items`);
	let total = 0;
	const texts = input.texts.map((text) => {
		if (typeof text !== "string" || !text.trim() || text.length > MAX_TEXT_CHARS)
			throw new Error(`Each text must be non-empty and <= ${MAX_TEXT_CHARS} chars`);
		total += text.length;
		return text;
	});
	if (total > MAX_TOTAL_CHARS) throw new Error(`Total text exceeds ${MAX_TOTAL_CHARS} chars`);
	const wanted = input.target === undefined || input.target === "auto" ? fallbackTarget : input.target;
	if (!(TRANSLATE_TARGETS as readonly string[]).includes(String(wanted))) throw new Error("Invalid target language");
	return { texts, target: wanted as TranslateTarget };
}

export interface TencentPiece {
	index: number;
	text: string;
}

const SENTENCE_BREAK = /[.!?。！？;；\n]/g;

function splitText(text: string, maxChars: number): string[] {
	const parts: string[] = [];
	let rest = text;
	while (rest.length > maxChars) {
		const window = rest.slice(0, maxChars);
		let cut = -1;
		SENTENCE_BREAK.lastIndex = 0;
		for (let match = SENTENCE_BREAK.exec(window); match; match = SENTENCE_BREAK.exec(window))
			if (match.index > maxChars * 0.5) cut = match.index + 1;
		const end = cut > 0 ? cut : maxChars;
		parts.push(rest.slice(0, end));
		rest = rest.slice(end);
	}
	if (rest) parts.push(rest);
	return parts;
}

export function tencentPieces(texts: string[], maxChars = TENCENT_MAX_CHARS): TencentPiece[] {
	const pieces: TencentPiece[] = [];
	texts.forEach((text, index) => {
		for (const part of splitText(text, maxChars)) pieces.push({ index, text: part });
	});
	return pieces;
}

export function tencentChunks(pieces: TencentPiece[], maxChars = TENCENT_MAX_CHARS): number[][] {
	const chunks: number[][] = [];
	let current: number[] = [];
	let chars = 0;
	pieces.forEach((piece, position) => {
		if (current.length && (chars + piece.text.length > maxChars || current.length >= MAX_TEXTS)) {
			chunks.push(current);
			current = [];
			chars = 0;
		}
		current.push(position);
		chars += piece.text.length;
	});
	if (current.length) chunks.push(current);
	return chunks;
}

export function tencentBody(texts: string[], target: TranslateTarget): string {
	return JSON.stringify({
		header: { fn: "auto_translation", client_key: TENCENT_CLIENT_KEY },
		type: "plain",
		model_category: "normal",
		text_domain: "",
		source: { lang: "auto", text_list: texts },
		target: { lang: TENCENT_LANG[target] },
	});
}

export function parseTencentResponse(json: unknown, expected: number): string[] {
	const entry = json as { header?: { ret_code?: unknown }; message?: unknown; auto_translation?: unknown } | null;
	const code = entry?.header?.ret_code;
	if (code !== "succ") {
		const detail = typeof entry?.message === "string" ? `: ${entry.message}` : "";
		throw new Error(`Tencent translate failed (${String(code ?? "unknown")})${detail}`);
	}
	const list = entry?.auto_translation;
	if (!Array.isArray(list) || list.length !== expected) throw new Error("Unexpected Tencent translate response");
	return list.map((text) => {
		if (typeof text !== "string") throw new Error("Unexpected Tencent translate response");
		return text;
	});
}

export function googleEndpoint(target: TranslateTarget): string {
	const url = new URL(GOOGLE_API_URL);
	url.searchParams.set("client", "gtx");
	url.searchParams.set("sl", "auto");
	url.searchParams.set("tl", target);
	url.searchParams.set("dt", "t");
	return url.href;
}

export function googleBody(text: string): string {
	return `q=${encodeURIComponent(text)}`;
}

export function parseGoogleResponse(json: unknown): string {
	if (!Array.isArray(json) || !Array.isArray(json[0])) throw new Error("Unexpected Google translate response");
	const parts: string[] = [];
	for (const segment of json[0] as unknown[]) {
		const text = Array.isArray(segment) ? segment[0] : undefined;
		if (typeof text === "string" && text) parts.push(text);
	}
	if (!parts.length) throw new Error("Unexpected Google translate response");
	return parts.join("");
}

export interface TranslateDeps {
	fetch?: typeof fetch;
}

const BROWSER_UA =
	"Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0.0.0 Safari/537.36";

const ENGINE_MODEL: Record<TranslateEngine, string> = { tencent: "腾讯翻译", google: "Google 翻译" };

async function tencentTranslate(request: TranslateRequest, deps: TranslateDeps): Promise<string[]> {
	const doFetch = deps.fetch ?? fetch;
	const pieces = tencentPieces(request.texts);
	const chunks = tencentChunks(pieces);

	const collected: Record<number, string>[] = request.texts.map(() => ({}));
	let cursor = 0;
	const worker = async (): Promise<void> => {
		while (cursor < chunks.length) {
			const positions = chunks[cursor++];
			const response = await doFetch(TENCENT_API_URL, {
				method: "POST",
				headers: {
					"Content-Type": "application/json",
					Accept: "application/json",
					Referer: "https://transmart.qq.com/zh-CN/index",
					"User-Agent": BROWSER_UA,
				},
				body: tencentBody(
					positions.map((position) => pieces[position].text),
					request.target,
				),
				signal: AbortSignal.timeout(20_000),
			});
			if (!response.ok) throw new Error(`Tencent translate failed (HTTP ${response.status})`);
			const translations = parseTencentResponse(await response.json(), positions.length);
			positions.forEach((position, offset) => {
				collected[pieces[position].index][position] = translations[offset];
			});
		}
	};
	await Promise.all(Array.from({ length: Math.min(CONCURRENCY, chunks.length) }, worker));
	return collected.map((slots, index) => {
		const keys = Object.keys(slots)
			.map(Number)
			.sort((a, b) => a - b);
		if (!keys.length) throw new Error(`Tencent translate missed text #${index}`);
		return keys.map((key) => slots[key]).join("");
	});
}

async function googleTranslate(request: TranslateRequest, deps: TranslateDeps): Promise<string[]> {
	const doFetch = deps.fetch ?? fetch;
	const out: string[] = new Array(request.texts.length);
	let cursor = 0;
	const worker = async (): Promise<void> => {
		while (cursor < request.texts.length) {
			const index = cursor++;
			const response = await doFetch(googleEndpoint(request.target), {
				method: "POST",
				headers: {
					"Content-Type": "application/x-www-form-urlencoded;charset=UTF-8",
					Accept: "application/json",
					"User-Agent": BROWSER_UA,
				},
				body: googleBody(request.texts[index]),
				signal: AbortSignal.timeout(20_000),
			});
			if (!response.ok) throw new Error(`Google translate failed (HTTP ${response.status})`);
			out[index] = parseGoogleResponse(await response.json());
		}
	};
	await Promise.all(Array.from({ length: Math.min(CONCURRENCY, request.texts.length) }, worker));
	return out;
}

const ENGINE_RUN: Record<TranslateEngine, (request: TranslateRequest, deps: TranslateDeps) => Promise<string[]>> = {
	tencent: tencentTranslate,
	google: googleTranslate,
};

function engineOrder(primary: TranslateEngine): TranslateEngine[] {
	return primary === "google" ? ["google", "tencent"] : ["tencent", "google"];
}

export interface TranslateOptions extends TranslateDeps {
	fallback?: boolean;
}

export async function translateTexts(
	request: TranslateRequest,
	options: TranslateOptions = {},
): Promise<{ translations: string[]; model: string }> {
	const order = options.fallback === false ? [request.engine] : engineOrder(request.engine);
	let failure: unknown;
	for (const engine of order) {
		try {
			const translations = await ENGINE_RUN[engine]({ ...request, engine }, options);
			return { translations, model: ENGINE_MODEL[engine] };
		} catch (error) {
			failure ??= error;
		}
	}
	throw failure instanceof Error ? failure : new Error("Translation failed");
}
