import { createHmac, randomUUID } from "node:crypto";

export const TOTP_ALGORITHMS = ["SHA1", "SHA256", "SHA512"] as const;
export type TotpAlgorithm = (typeof TOTP_ALGORITHMS)[number];

export interface TotpEntry {
	id: string;

	label: string;
	issuer: string;
	account: string;

	secret: string;
	algorithm: TotpAlgorithm;
	digits: number;
	period: number;

	origin: string;
	createdAt: number;

	order: number;
}

export type PublicTotpEntry = Omit<TotpEntry, "secret">;

export interface TotpCode {
	code: string;

	remainingMs: number;
	period: number;
}

const BASE32_ALPHABET = "ABCDEFGHIJKLMNOPQRSTUVWXYZ234567";
const DEFAULTS = { algorithm: "SHA1" as TotpAlgorithm, digits: 6, period: 30 };

export function base32Decode(input: string): Buffer {
	const clean = String(input ?? "")
		.replace(/[\s-]/g, "")
		.replace(/=+$/g, "")
		.toUpperCase();
	if (!clean) throw new Error("TOTP secret is empty");
	const bytes: number[] = [];
	let buffer = 0;
	let bits = 0;
	for (const char of clean) {
		const value = BASE32_ALPHABET.indexOf(char);
		if (value < 0) throw new Error(`TOTP secret is not valid Base32 (bad character "${char}")`);
		buffer = (buffer << 5) | value;
		bits += 5;
		if (bits >= 8) {
			bits -= 8;
			bytes.push((buffer >> bits) & 0xff);
		}
	}
	if (!bytes.length) throw new Error("TOTP secret is too short");
	return Buffer.from(bytes);
}

export function hotp(secret: Buffer, counter: number, digits: number, algorithm: TotpAlgorithm): string {
	const message = Buffer.alloc(8);

	message.writeBigUInt64BE(BigInt(counter));
	const digest = createHmac(algorithm.toLowerCase(), secret).update(message).digest();
	const offset = digest[digest.length - 1] & 0x0f;
	const binary =
		((digest[offset] & 0x7f) << 24) |
		((digest[offset + 1] & 0xff) << 16) |
		((digest[offset + 2] & 0xff) << 8) |
		(digest[offset + 3] & 0xff);
	return String(binary % 10 ** digits).padStart(digits, "0");
}

export function totpCode(
	entry: Pick<TotpEntry, "secret" | "algorithm" | "digits" | "period">,
	now = Date.now(),
): TotpCode {
	const period = Math.max(1, Math.floor(entry.period || DEFAULTS.period));
	const digits = Math.min(10, Math.max(0, Math.floor(entry.digits || DEFAULTS.digits)));
	const elapsed = now % (period * 1000);
	return {
		code: hotp(base32Decode(entry.secret), Math.floor(now / 1000 / period), digits, entry.algorithm),
		remainingMs: period * 1000 - elapsed,
		period,
	};
}

function algorithm(value: unknown): TotpAlgorithm {
	const upper = String(value ?? DEFAULTS.algorithm)
		.trim()
		.toUpperCase();
	if (!(TOTP_ALGORITHMS as readonly string[]).includes(upper)) throw new Error(`Unsupported TOTP algorithm "${value}"`);
	return upper as TotpAlgorithm;
}

function digits(value: unknown): number {
	if (value === undefined || value === null || value === "") return DEFAULTS.digits;
	const parsed = Number(value);
	if (!Number.isInteger(parsed) || parsed < 6 || parsed > 8) throw new Error("TOTP digits must be 6, 7 or 8");
	return parsed;
}

function period(value: unknown): number {
	if (value === undefined || value === null || value === "") return DEFAULTS.period;
	const parsed = Number(value);
	if (!Number.isInteger(parsed) || parsed < 1 || parsed > 3600) throw new Error("TOTP period must be 1..3600 seconds");
	return parsed;
}

function normalizeSecret(value: string): string {
	const clean = String(value ?? "")
		.replace(/[\s-]/g, "")
		.replace(/=+$/g, "")
		.toUpperCase();
	base32Decode(clean);
	return clean;
}

export function normalizeOrigin(value: unknown): string {
	if (typeof value !== "string" || !value.trim()) return "";
	try {
		const url = new URL(value.trim());
		return url.protocol === "http:" || url.protocol === "https:" ? url.origin : "";
	} catch {
		return "";
	}
}

export interface OtpauthDraft {
	issuer: string;
	account: string;
	secret: string;
	algorithm: TotpAlgorithm;
	digits: number;
	period: number;
	label: string;
}

export function parseOtpauth(value: unknown): OtpauthDraft {
	const raw = String(value ?? "").trim();
	if (!raw) throw new Error("Empty QR code");
	let url: URL;
	try {
		url = new URL(raw);
	} catch {
		throw new Error("This is not an otpauth:// link");
	}
	if (url.protocol !== "otpauth:") throw new Error("This is not an otpauth:// link");
	const type = url.hostname.toLowerCase();
	if (type !== "totp") throw new Error("Only time-based (totp) codes are supported");
	const secret = normalizeSecret(url.searchParams.get("secret") ?? "");
	const label = decodeURIComponent(url.pathname.replace(/^\/+/, "")).trim();

	const split = label.indexOf(":");
	const labelIssuer = split > 0 ? label.slice(0, split).trim() : "";
	const account = (split > 0 ? label.slice(split + 1) : label).trim();
	const issuer = (url.searchParams.get("issuer") ?? "").trim() || labelIssuer;
	return {
		issuer,
		account,
		secret,
		algorithm: algorithm(url.searchParams.get("algorithm")),
		digits: digits(url.searchParams.get("digits")),
		period: period(url.searchParams.get("period")),
		label: [issuer, account].filter(Boolean).join(": ") || issuer || account || "TOTP",
	};
}

export function createTotpEntry(
	uri: string,
	options: { origin?: string; order?: number; now?: number } = {},
): TotpEntry {
	const draft = parseOtpauth(uri);
	return {
		id: randomUUID(),
		label: draft.label,
		issuer: draft.issuer,
		account: draft.account,
		secret: draft.secret,
		algorithm: draft.algorithm,
		digits: draft.digits,
		period: draft.period,
		origin: normalizeOrigin(options.origin),
		createdAt: options.now ?? Date.now(),
		order: options.order ?? 0,
	};
}

export function normalizeTotpEntry(value: unknown): TotpEntry {
	if (!value || typeof value !== "object") throw new Error("Invalid TOTP entry");
	const item = value as Record<string, unknown>;
	const secret = normalizeSecret(typeof item.secret === "string" ? item.secret : "");
	const issuer = typeof item.issuer === "string" ? item.issuer.trim() : "";
	const account = typeof item.account === "string" ? item.account.trim() : "";
	return {
		id: typeof item.id === "string" && item.id ? item.id : randomUUID(),
		label:
			(typeof item.label === "string" ? item.label.trim() : "") ||
			[issuer, account].filter(Boolean).join(": ") ||
			"TOTP",
		issuer,
		account,
		secret,
		algorithm: algorithm(item.algorithm),
		digits: digits(item.digits),
		period: period(item.period),
		origin: normalizeOrigin(item.origin),
		createdAt: Number.isFinite(item.createdAt) ? Number(item.createdAt) : Date.now(),
		order: Number.isFinite(item.order) ? Number(item.order) : 0,
	};
}

export function normalizeTotpEntries(value: unknown): TotpEntry[] {
	if (value === undefined || value === null) return [];
	if (!Array.isArray(value)) throw new Error("Invalid TOTP data");
	const entries = value.map(normalizeTotpEntry);

	return entries
		.map((entry, index) => ({ entry, index }))
		.sort((a, b) => a.entry.order - b.entry.order || a.index - b.index)
		.map(({ entry }) => entry);
}

export function publicTotp(entry: TotpEntry): PublicTotpEntry {
	const { secret: _secret, ...rest } = entry;
	return rest;
}

export function sortTotpEntries(entries: TotpEntry[]): TotpEntry[] {
	return entries
		.slice()
		.sort((a, b) => a.order - b.order)
		.map((entry, order) => (entry.order === order ? entry : { ...entry, order }));
}

export function reorderTotpEntries(entries: TotpEntry[], ids: unknown): TotpEntry[] {
	const wanted = Array.isArray(ids) ? ids.filter((id): id is string => typeof id === "string") : [];
	const byId = new Map(entries.map((entry) => [entry.id, entry]));
	const next: TotpEntry[] = [];
	for (const id of wanted) {
		const entry = byId.get(id);
		if (!entry) continue;
		next.push(entry);
		byId.delete(id);
	}

	for (const entry of sortTotpEntries([...byId.values()])) next.push(entry);
	return next.map((entry, order) => (entry.order === order ? entry : { ...entry, order }));
}

export function totpMatchesUrl(entry: Pick<TotpEntry, "origin">, url: string): boolean {
	if (!entry.origin) return false;
	return normalizeOrigin(url) === entry.origin;
}

export function toOtpauthUri(entry: TotpEntry): string {
	const label = [entry.issuer, entry.account].filter(Boolean).join(":");
	const url = new URL(`otpauth://totp/${encodeURIComponent(label || entry.label)}`);
	url.searchParams.set("secret", entry.secret);
	if (entry.issuer) url.searchParams.set("issuer", entry.issuer);
	if (entry.algorithm !== DEFAULTS.algorithm) url.searchParams.set("algorithm", entry.algorithm);
	if (entry.digits !== DEFAULTS.digits) url.searchParams.set("digits", String(entry.digits));
	if (entry.period !== DEFAULTS.period) url.searchParams.set("period", String(entry.period));
	return url.toString();
}
