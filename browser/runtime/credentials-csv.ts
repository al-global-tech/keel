import { randomUUID } from "node:crypto";
import type { PasswordEntry } from "../storage/index.js";
import { isWebUrl, webOrigin } from "./urls.js";

export const CSV_MAX_ROWS = 5000;

export interface ImportedCredential {
	name: string;
	url: string;
	username: string;
	password: string;
}

export interface CsvParseResult {
	rows: ImportedCredential[];

	skipped: number;
}

export interface MergeResult {
	entries: PasswordEntry[];

	imported: number;

	updated: number;

	duplicate: number;
}

const COLUMNS = {
	name: ["name", "title", "名称", "标题"],
	url: ["url", "login_uri", "login_url", "website", "uri", "网址", "链接"],
	username: ["username", "login", "login_username", "account", "email", "账号", "用户名", "账户"],
	password: ["password", "login_password", "pass", "pwd", "密码"],
} as const;

type ColumnKey = keyof typeof COLUMNS;

const POSITIONS: Record<ColumnKey, number> = { name: 0, url: 1, username: 2, password: 3 };

export function parseDelimitedRows(text: string, delimiter = ","): string[][] {
	const input = text.charCodeAt(0) === 0xfeff ? text.slice(1) : text;
	const rows: string[][] = [];
	let cells: string[] = [];
	let field = "";
	let quoted = false;
	for (let index = 0; index < input.length; index += 1) {
		const char = input[index];
		if (quoted) {
			if (char !== '"') {
				field += char;
				continue;
			}
			if (input[index + 1] === '"') {
				field += '"';
				index += 1;
				continue;
			}
			quoted = false;
			continue;
		}
		if (char === '"' && field === "") {
			quoted = true;
			continue;
		}
		if (char === delimiter) {
			cells.push(field);
			field = "";
			continue;
		}
		if (char === "\r" || char === "\n") {
			cells.push(field);
			rows.push(cells);
			cells = [];
			field = "";
			if (char === "\r" && input[index + 1] === "\n") index += 1;
			continue;
		}
		field += char;
	}
	cells.push(field);
	rows.push(cells);

	return rows.filter((row) => row.some((cell) => cell.trim() !== ""));
}

function detectDelimiter(text: string): string {
	const line = text.split(/\r?\n/, 1)[0] ?? "";
	return (line.match(/\t/g)?.length ?? 0) > (line.match(/,/g)?.length ?? 0) ? "\t" : ",";
}

function headerIndex(row: string[]): Record<ColumnKey, number> | null {
	const lower = row.map((cell) => cell.trim().toLowerCase());
	const found: Partial<Record<ColumnKey, number>> = {};
	for (const key of Object.keys(COLUMNS) as ColumnKey[]) {
		const index = lower.findIndex((cell) => (COLUMNS[key] as readonly string[]).includes(cell));
		if (index >= 0) found[key] = index;
	}

	if (found.url === undefined && found.password === undefined) return null;
	return found as Record<ColumnKey, number>;
}

export function credentialUrl(value: string): string | null {
	const text = value.trim();
	if (!text || /[\u0000-\u0020\u007f]/.test(text)) return null;
	const hostWithPort = /^[a-z\d.-]+:\d+(?:[/?#]|$)/i.test(text);
	const candidate = !hostWithPort && /^[a-z][a-z\d+.-]*:/i.test(text) ? text : `https://${text}`;
	if (!isWebUrl(candidate)) return null;
	return new URL(candidate).href;
}

export function parseCredentialCsv(text: string): CsvParseResult {
	const table = parseDelimitedRows(text, detectDelimiter(text));
	if (table.length === 0) return { rows: [], skipped: 0 };
	const header = headerIndex(table[0]);
	const body = header ? table.slice(1) : table;
	const rows: ImportedCredential[] = [];
	let skipped = 0;
	for (const cells of body.slice(0, CSV_MAX_ROWS)) {
		const value = (key: ColumnKey): string => {
			const index = header ? header[key] : POSITIONS[key];
			return index === undefined ? "" : (cells[index] ?? "").trim();
		};
		const url = credentialUrl(value("url"));
		const password = value("password");

		if (!url || !password) {
			skipped += 1;
			continue;
		}
		rows.push({
			name: value("name") || new URL(url).hostname,
			url,
			username: value("username"),
			password,
		});
	}
	return { rows, skipped };
}

const keyOf = (url: string, username: string): string =>
	`${webOrigin(url) || url.toLowerCase()}\n${username.trim().toLowerCase()}`;

export function mergeCredentials(existing: PasswordEntry[], rows: ImportedCredential[]): MergeResult {
	const entries: PasswordEntry[] = [];
	const index = new Map<string, PasswordEntry>();
	const result: MergeResult = { entries, imported: 0, updated: 0, duplicate: 0 };
	for (const entry of existing) {
		const key = keyOf(entry.url, entry.username);
		if (index.has(key)) {
			result.duplicate += 1;
			continue;
		}
		const copy = { ...entry };
		index.set(key, copy);
		entries.push(copy);
	}
	for (const row of rows) {
		const key = keyOf(row.url, row.username);
		const current = index.get(key);
		if (!current) {
			const entry: PasswordEntry = {
				id: randomUUID(),
				name: row.name,
				url: row.url,
				username: row.username,
				password: row.password,
				createdAt: new Date().toISOString(),
			};
			entries.push(entry);
			index.set(key, entry);
			result.imported += 1;
			continue;
		}
		if (current.password === row.password) {
			result.duplicate += 1;
			continue;
		}
		current.password = row.password;
		result.updated += 1;
	}
	return result;
}
