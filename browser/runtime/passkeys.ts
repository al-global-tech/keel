import { randomUUID } from "node:crypto";

export interface StoredPasskey {

	id: string;

	rpId: string;

	origin: string;

	credentialId: string;

	privateKey: string;
	userHandle: string;
	userName: string;
	userDisplayName: string;
	signCount: number;
	label: string;
	createdAt: string;
}

export type PublicPasskey = Omit<StoredPasskey, "privateKey">;

export interface CdpCredential {
	credentialId: string;
	isResidentCredential: boolean;
	rpId: string;
	privateKey: string;
	userHandle?: string;
	signCount: number;
	userName?: string;
	userDisplayName?: string;
}

export function publicPasskey(entry: StoredPasskey): PublicPasskey {
	const { privateKey, ...rest } = entry;
	return rest;
}

const text = (value: unknown): string => (typeof value === "string" ? value : "");
const num = (value: unknown): number => (typeof value === "number" && Number.isFinite(value) ? value : 0);

export function normalizePasskeys(value: unknown): StoredPasskey[] {
	if (!Array.isArray(value)) return [];
	const out: StoredPasskey[] = [];
	const seen = new Set<string>();
	for (const item of value) {
		if (!item || typeof item !== "object") continue;
		const entry = item as Record<string, unknown>;
		const credentialId = text(entry.credentialId);
		const privateKey = text(entry.privateKey);
		const rpId = text(entry.rpId).toLowerCase();
		if (!credentialId || !privateKey || !rpId || seen.has(credentialId)) continue;
		seen.add(credentialId);
		out.push({
			id: text(entry.id) || randomUUID(),
			rpId,
			origin: text(entry.origin),
			credentialId,
			privateKey,
			userHandle: text(entry.userHandle),
			userName: text(entry.userName),
			userDisplayName: text(entry.userDisplayName),
			signCount: num(entry.signCount),
			label: text(entry.label) || text(entry.userName) || rpId,
			createdAt: text(entry.createdAt) || new Date().toISOString(),
		});
	}
	return out;
}

export function passkeysForHost(entries: StoredPasskey[], host: string): StoredPasskey[] {
	const target = host.toLowerCase();
	if (!target) return [];
	return entries.filter((entry) => {
		const rpId = entry.rpId.toLowerCase();
		return rpId === target || target.endsWith(`.${rpId}`);
	});
}

export function passkeyFromCredential(
	credential: CdpCredential,
	origin: string,
	now = new Date().toISOString(),
): StoredPasskey | null {
	if (!credential?.credentialId || !credential.privateKey || !credential.rpId) return null;
	const userName = text(credential.userName);
	return {
		id: randomUUID(),
		rpId: credential.rpId.toLowerCase(),
		origin,
		credentialId: credential.credentialId,
		privateKey: credential.privateKey,
		userHandle: text(credential.userHandle),
		userName,
		userDisplayName: text(credential.userDisplayName),
		signCount: num(credential.signCount),
		label: userName || credential.rpId,
		createdAt: now,
	};
}

export function toCdpCredential(entry: StoredPasskey): CdpCredential {
	return {
		credentialId: entry.credentialId,
		isResidentCredential: true,
		rpId: entry.rpId,
		privateKey: entry.privateKey,
		...(entry.userHandle ? { userHandle: entry.userHandle } : {}),
		signCount: entry.signCount,
		...(entry.userName ? { userName: entry.userName } : {}),
		...(entry.userDisplayName ? { userDisplayName: entry.userDisplayName } : {}),
	};
}

export function upsertPasskey(entries: StoredPasskey[], entry: StoredPasskey): StoredPasskey[] {
	const index = entries.findIndex((item) => item.credentialId === entry.credentialId);
	if (index < 0) return [...entries, entry];
	const next = entries.slice();
	next[index] = { ...next[index], ...entry, id: next[index].id, createdAt: next[index].createdAt };
	return next;
}
