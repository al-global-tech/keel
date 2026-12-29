import { homedir } from "node:os";
import { join } from "node:path";
import { readFile } from "node:fs/promises";
import { writeAtomic } from "./atomic-file.js";
import { resolveEngineCliLaunch } from "./engine-cli.js";
import { runProcess, firstLine } from "./run-process.js";

export const DSH_ACP_PROFILE = "acp";

export function dshHome(): string {
	return process.env.DSH_HOME?.trim() || join(homedir(), ".dsh");
}

export function dshProfileDir(profile: string = DSH_ACP_PROFILE): string {
	return join(dshHome(), "profiles", profile);
}

export function dshOverlayPath(dataDir: string): string {
	return join(dataDir, "dsh", "overlay.json");
}

export interface DshRowOverride {
	id: string;
	disabled: boolean;
}

export interface DshProfileRow {
	id: string;
	name?: string;

	disabled: boolean;

	source?: string;
}

function normalizeOverrides(value: unknown): DshRowOverride[] {
	if (!Array.isArray(value)) return [];
	const out: DshRowOverride[] = [];
	for (const entry of value) {
		if (!entry || typeof entry !== "object") continue;
		const id = (entry as { id?: unknown }).id;
		const disabled = (entry as { disabled?: unknown }).disabled;
		if (typeof id !== "string" || !id.trim() || typeof disabled !== "boolean") continue;
		out.push({ id: id.trim(), disabled });
	}
	return out;
}

export async function readDshOverlay(dataDir: string): Promise<DshRowOverride[]> {
	try {
		const raw = await readFile(dshOverlayPath(dataDir), "utf8");
		return normalizeOverrides(JSON.parse(raw));
	} catch {
		return [];
	}
}

export async function writeDshOverlay(dataDir: string, rows: readonly DshRowOverride[]): Promise<void> {
	const deduped = new Map<string, boolean>();
	for (const row of rows) deduped.set(row.id, row.disabled);
	const body = [...deduped].map(([id, disabled]) => ({ id, disabled }));
	await writeAtomic(
		dshOverlayPath(dataDir),
		JSON.stringify(
			body.sort((a, b) => a.id.localeCompare(b.id)),
			null,
			2,
		) + "\n",
		{ mode: 0o600 },
	);
}

export function dshOverlayPatch(rows: readonly DshRowOverride[]): DshRowOverride[] {
	return rows.map((row) => ({ id: row.id, disabled: row.disabled }));
}

export function parseDshDumpConfig(text: string): DshProfileRow[] {
	const rows: DshProfileRow[] = [];
	let source: string | undefined;
	let current: DshProfileRow | undefined;
	for (const rawLine of text.split(/\r?\n/)) {
		const line = rawLine.trimEnd();
		const layer = /^#\s*==\s*(.+)$/.exec(line);
		if (layer) {
			source = layer[1].trim();
			current = undefined;
			continue;
		}
		const start = /^-\s*id:\s*(.+)$/.exec(line);
		if (start) {
			const id = unquote(start[1]);
			if (!id) {
				current = undefined;
				continue;
			}
			current = { id, disabled: false, ...(source ? { source } : {}) };
			rows.push(current);
			continue;
		}
		if (!current || !/^\s+\S/.test(line)) continue;
		const field = /^\s+([A-Za-z_][\w-]*):\s*(.*)$/.exec(line);
		if (!field) continue;
		const [, key, value] = field;
		if (key === "name" && !current.name) {
			const name = unquote(value);
			if (name) current.name = name;
		} else if (key === "disabled") {
			current.disabled = value.trim().toLowerCase() === "true";
		}
	}
	return rows;
}

function unquote(value: string): string {
	const trimmed = value.trim();
	if ((trimmed.startsWith("'") && trimmed.endsWith("'")) || (trimmed.startsWith('"') && trimmed.endsWith('"'))) {
		return trimmed.slice(1, -1).trim();
	}
	return trimmed;
}

export interface DshDumpResult {
	rows: DshProfileRow[];

	error?: string;
}

export async function readDshProfileRows(options: {
	timeoutMs?: number;
	executablePath?: string;
	profile?: string;
}): Promise<DshDumpResult> {
	const profile = options.profile ?? DSH_ACP_PROFILE;
	let launch: { file: string; args: string[] };
	try {
		launch = resolveEngineCliLaunch("dsh", {
			args: ["--profile", profile, "--dump-config"],
			...(options.executablePath ? { executablePath: options.executablePath } : {}),
		});
	} catch (error) {
		return { rows: [], error: error instanceof Error ? error.message : String(error) };
	}
	const result = await runProcess({
		cmd: launch.file,
		args: launch.args,
		timeoutMs: options.timeoutMs ?? 15_000,
		maxBytes: 4 * 1024 * 1024,
	});
	if (result.code !== 0) {
		const detail = firstLine(result.stderr) || firstLine(result.stdout);
		const reason = result.spawnError
			? result.spawnError
			: result.timedOut
				? "dsh --dump-config timed out"
				: detail || `dsh --dump-config exited with code ${result.code ?? "null"}`;
		return { rows: [], error: reason };
	}
	return { rows: parseDshDumpConfig(result.stdout) };
}

export function effectiveRows(
	rows: readonly DshProfileRow[],
	overrides: readonly DshRowOverride[],
): Array<DshProfileRow & { overridden: boolean }> {
	const byId = new Map(overrides.map((row) => [row.id, row.disabled]));
	return rows.map((row) => {
		const override = byId.get(row.id);
		return override === undefined ? { ...row, overridden: false } : { ...row, disabled: override, overridden: true };
	});
}
