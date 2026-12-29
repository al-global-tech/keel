import { randomUUID } from "node:crypto";
import { basename, join } from "node:path";
import { openVersionedDoc } from "./core/runtime/versioned-doc.js";
import type { SavedCustomCli } from "../shared/protocol.js";

export const CUSTOM_CLI_DOC_VERSION = 1;
export const MAX_CUSTOM_CLIS = 50;
const NAME_MAX = 60;
const EXECUTABLE_MAX = 1024;
const ARG_MAX = 512;
const MAX_ARGS = 64;

interface CustomCliDocument {
	clis: SavedCustomCli[];
}

export const customCliDocPath = (dataDir: string): string => join(dataDir, "custom-clis.json");

function isRecord(value: unknown): value is Record<string, unknown> {
	return !!value && typeof value === "object" && !Array.isArray(value);
}

function cleanText(value: unknown, max: number): string | null {
	if (typeof value !== "string") return null;
	const trimmed = value.trim();
	if (!trimmed || trimmed.length > max) return null;
	// eslint-disable-next-line no-control-regex
	if (/[\u0000-\u001f\u007f]/.test(trimmed)) return null;
	return trimmed;
}

function cleanArgs(value: unknown): string[] | null {
	if (value === undefined) return [];
	if (!Array.isArray(value) || value.length > MAX_ARGS) return null;
	const out: string[] = [];
	for (const item of value) {
		const arg = cleanText(item, ARG_MAX);
		if (arg === null) return null;
		out.push(arg);
	}
	return out;
}

function normalizeStored(value: unknown): SavedCustomCli | null {
	if (!isRecord(value)) return null;
	const id = typeof value.id === "string" && /^[A-Za-z0-9_-]{8,64}$/.test(value.id) ? value.id : null;
	const executable = cleanText(value.executable, EXECUTABLE_MAX);
	if (!id || !executable) return null;
	const args = cleanArgs(value.args);
	if (!args) return null;
	const name = cleanText(value.name, NAME_MAX) ?? basename(executable);
	const createdAt = typeof value.createdAt === "number" && Number.isFinite(value.createdAt) ? value.createdAt : 0;
	const updatedAt =
		typeof value.updatedAt === "number" && Number.isFinite(value.updatedAt) ? value.updatedAt : createdAt;
	return { id, name, executable, args, createdAt, updatedAt };
}

function normalizeList(value: unknown): SavedCustomCli[] {
	if (!Array.isArray(value)) return [];
	const seen = new Set<string>();
	const out: SavedCustomCli[] = [];
	for (const item of value) {
		const cli = normalizeStored(item);
		if (!cli || seen.has(cli.id)) continue;
		seen.add(cli.id);
		out.push(cli);
		if (out.length >= MAX_CUSTOM_CLIS) break;
	}
	return out;
}

export interface CustomCliStore {
	list(): SavedCustomCli[];

	save(input: { id?: string; name?: string; executable: string; args?: string[] }): Promise<SavedCustomCli>;
	remove(id: string): Promise<boolean>;
}

function openStore(dataDir: string) {
	return openVersionedDoc<CustomCliDocument>({
		file: customCliDocPath(dataDir),
		label: "custom-clis",
		versions: [CUSTOM_CLI_DOC_VERSION],
		parse: (value) => {

			if (!isRecord(value) || !Array.isArray(value.clis)) return null;
			return { clis: normalizeList(value.clis) };
		},
		serialize: (value) => ({ version: CUSTOM_CLI_DOC_VERSION, clis: value.clis }),
		empty: () => ({ clis: [] }),
	});
}

export function customCliStore(dataDir: string): CustomCliStore {
	const doc = openStore(dataDir);
	return {
		list: () => doc.read().clis,
		async save(input) {
			const executable = cleanText(input.executable, EXECUTABLE_MAX);
			if (!executable) throw new Error("executable required");
			const args = cleanArgs(input.args);
			if (!args) throw new Error("args invalid");
			const name = cleanText(input.name, NAME_MAX) ?? basename(executable);
			const current = doc.assertWritable().clis;
			const sameConfig = (item: SavedCustomCli) =>
				item.executable === executable && item.args.join("\u0000") === args.join("\u0000");

			const existing =
				(typeof input.id === "string" ? current.find((item) => item.id === input.id) : undefined) ??
				current.find(sameConfig);
			const now = Date.now();
			const saved: SavedCustomCli = {
				id: existing?.id ?? randomUUID(),
				name,
				executable,
				args,
				createdAt: existing?.createdAt ?? now,
				updatedAt: now,
			};
			const next = [saved, ...current.filter((item) => item.id !== saved.id && !sameConfig(item))].slice(
				0,
				MAX_CUSTOM_CLIS,
			);
			await doc.write({ clis: next });
			return saved;
		},
		async remove(id) {
			const current = doc.assertWritable().clis;
			const next = current.filter((item) => item.id !== id);
			if (next.length === current.length) return false;
			await doc.write({ clis: next });
			return true;
		},
	};
}
