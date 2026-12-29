import { normalizeSessionPathKey } from "./path-key";
import { extractSessionIdFromPath } from "./session-url";

export interface SessionIdentitySource {
	id?: string | null;
	sessionId?: string | null;
	sessionFile?: string | null;
	path?: string | null;
}

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

const normalizePath = normalizeSessionPathKey;

const isTranscriptPath = (value: string): boolean => value.endsWith(".jsonl");

function transcriptSessionId(file: string): string | null {
	if (!isTranscriptPath(file)) return null;
	const derived = extractSessionIdFromPath(file)?.trim() ?? "";
	return UUID.test(derived) ? derived.toLowerCase() : null;
}

export function sessionIdentityKeys(source: SessionIdentitySource): string[] {
	const keys: string[] = [];
	const conversationId = source.id?.trim();
	if (conversationId) keys.push(`conv:${conversationId.replace(/\\/g, "/").toLowerCase()}`);
	const explicitId = source.sessionId?.trim();
	if (explicitId) keys.push(`sid:${explicitId.toLowerCase()}`);
	const file = normalizePath(source.sessionFile || source.path);
	if (file) {
		keys.push(`file:${file}`);
		const derived = transcriptSessionId(file);
		if (derived) keys.push(`sid:${derived}`);
		else if (!file.includes("/")) keys.push(`conv:${file}`);
	}
	return [...new Set(keys)];
}

const GENERIC_TRANSCRIPT_FILENAME = /^(?:events|session|transcript|history|messages)(?:\.v\d+)?\.jsonl(?:\.zstd)?$/;

export function sessionLookupKeys(source: SessionIdentitySource): string[] {
	const keys = sessionIdentityKeys(source);
	const file = normalizePath(source.sessionFile || source.path);
	const fileName = file.split("/").pop();
	return fileName && !GENERIC_TRANSCRIPT_FILENAME.test(fileName) ? [...keys, `fn:${fileName}`] : keys;
}

export class SessionIdentityIndex<T> {
	private readonly items = new Map<string, T>();

	add(source: SessionIdentitySource, value: T, keys = sessionIdentityKeys(source)): T {
		for (const key of keys) this.items.set(key, value);
		return value;
	}

	get(source: SessionIdentitySource, keys = sessionIdentityKeys(source)): T | undefined {
		for (const key of keys) {
			const hit = this.items.get(key);
			if (hit !== undefined) return hit;
		}
		return undefined;
	}

	has(source: SessionIdentitySource): boolean {
		return this.get(source) !== undefined;
	}

	get size(): number {
		return this.items.size;
	}
}
