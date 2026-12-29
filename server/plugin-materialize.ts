import { existsSync, mkdirSync, mkdtempSync, readFileSync, renameSync, rmSync } from "node:fs";
import { dirname, join } from "node:path";
import { writeJsonAtomic } from "./atomic-file.js";
import { copyTree, listTreeFiles, pruneTreeFiles, SKIP_VCS_AND_DEPS } from "./fs-copy.js";

export const MATERIALIZE_RECEIPT = ".pi-materialized.json";

export interface MaterializeReceipt {
	version: 1;
	id: string;

	installedVersion: string;

	files: string[];
	at: string;
}

export type MaterializeStatus = "created" | "upgraded" | "repaired" | "present" | "source-invalid" | "failed";

export interface MaterializeOutcome {
	status: MaterializeStatus;
	id: string;
	files: number;
	error?: string;
}

export interface MaterializeOptions {
	id: string;

	sourceDir: string;

	targetDir: string;

	upgrade?: boolean;

	beforeOverwrite?: () => void;
	skip?: readonly string[];
}

function readSourceVersion(sourceDir: string, id: string): string | null {
	try {
		const raw = JSON.parse(readFileSync(join(sourceDir, "manifest.json"), "utf8")) as {
			id?: unknown;
			version?: unknown;
		};
		if (raw?.id !== undefined && raw.id !== id) return null;
		return typeof raw.version === "string" ? raw.version.trim() : "";
	} catch {
		return null;
	}
}

export function readMaterializeReceipt(targetDir: string): MaterializeReceipt | null {
	try {
		const raw = JSON.parse(readFileSync(join(targetDir, MATERIALIZE_RECEIPT), "utf8")) as Partial<MaterializeReceipt>;
		if (raw?.version !== 1 || typeof raw.id !== "string" || !Array.isArray(raw.files)) return null;
		return {
			version: 1,
			id: raw.id,
			installedVersion: typeof raw.installedVersion === "string" ? raw.installedVersion : "",
			files: raw.files.filter((f): f is string => typeof f === "string"),
			at: typeof raw.at === "string" ? raw.at : "",
		};
	} catch {
		return null;
	}
}

function readInstalledVersion(targetDir: string, fallback: string): string {
	try {
		const raw = JSON.parse(readFileSync(join(targetDir, "manifest.json"), "utf8")) as { version?: unknown };
		return typeof raw.version === "string" ? raw.version.trim() : fallback;
	} catch {
		return fallback;
	}
}

async function writeReceipt(targetDir: string, receipt: MaterializeReceipt): Promise<void> {
	await writeJsonAtomic(join(targetDir, MATERIALIZE_RECEIPT), receipt, 0);
}

export function isMaterialized(targetDir: string, id: string): boolean {
	const receipt = readMaterializeReceipt(targetDir);
	if (!receipt || receipt.id !== id || receipt.files.length === 0) return false;
	if (!existsSync(join(targetDir, "manifest.json"))) return false;
	return receipt.files.every((rel) => existsSync(join(targetDir, rel)));
}

function missingFromTarget(sourceDir: string, targetDir: string, skip: readonly string[]): string[] {
	const have = new Set(listTreeFiles(targetDir, { skip }));
	return listTreeFiles(sourceDir, { skip }).filter((rel) => !have.has(rel));
}

function replaceDir(staging: string, targetDir: string): void {
	try {
		renameSync(staging, targetDir);
	} catch (err) {

		if (!existsSync(targetDir)) throw err;
		rmSync(targetDir, { recursive: true, force: true });
		renameSync(staging, targetDir);
	}
}

export async function materializePlugin(opts: MaterializeOptions): Promise<MaterializeOutcome> {
	const { id, sourceDir, targetDir } = opts;
	const skip = opts.skip ?? SKIP_VCS_AND_DEPS;
	const sourceVersion = readSourceVersion(sourceDir, id);
	if (sourceVersion === null) return { status: "source-invalid", id, files: 0 };

	const exists = existsSync(targetDir);
	const hasTargetManifest = exists && existsSync(join(targetDir, "manifest.json"));
	const previous = readMaterializeReceipt(targetDir);
	const complete =
		hasTargetManifest && (isMaterialized(targetDir, id) || missingFromTarget(sourceDir, targetDir, skip).length === 0);
	const stamp = new Date().toISOString();

	try {
		if (!exists) {
			mkdirSync(dirname(targetDir), { recursive: true });
			const staging = mkdtempSync(join(dirname(targetDir), ".materialize-"));
			let count = 0;
			try {
				copyTree(sourceDir, staging, { skip });
				const files = listTreeFiles(staging, { skip });
				count = files.length;
				if (!existsSync(join(staging, "manifest.json")) || files.length === 0) {
					throw new Error(`copy produced no payload (${files.length} files) — source ${sourceDir}`);
				}
				await writeReceipt(staging, { version: 1, id, installedVersion: sourceVersion, files, at: stamp });
				replaceDir(staging, targetDir);
			} finally {
				rmSync(staging, { recursive: true, force: true });
			}
			return { status: "created", id, files: count };
		}

		if (opts.upgrade && hasTargetManifest) {
			opts.beforeOverwrite?.();
			copyTree(sourceDir, targetDir, { skip });
			if (!existsSync(join(targetDir, "manifest.json"))) {
				throw new Error(`copy left no manifest.json in ${targetDir}`);
			}
			const files = listTreeFiles(targetDir, { skip });
			await writeReceipt(targetDir, { version: 1, id, installedVersion: sourceVersion, files, at: stamp });
			pruneStale(targetDir, previous, files, id);
			return { status: "upgraded", id, files: files.length };
		}

		if (complete) return { status: "present", id, files: previous?.files.length ?? 0 };

		copyTree(sourceDir, targetDir, { skip, missingOnly: true });
		if (!existsSync(join(targetDir, "manifest.json"))) {
			throw new Error(`copy left no manifest.json in ${targetDir}`);
		}
		const files = listTreeFiles(targetDir, { skip });
		await writeReceipt(targetDir, {
			version: 1,
			id,
			installedVersion: readInstalledVersion(targetDir, sourceVersion),
			files,
			at: stamp,
		});
		pruneStale(targetDir, previous, files, id);
		return { status: "repaired", id, files: files.length };
	} catch (err) {
		return { status: "failed", id, files: 0, error: err instanceof Error ? err.message : String(err) };
	}
}

function pruneStale(
	targetDir: string,
	previous: MaterializeReceipt | null,
	files: readonly string[],
	id: string,
): void {
	if (!previous || previous.id !== id) return;
	const current = new Set(files);
	pruneTreeFiles(
		targetDir,
		previous.files.filter((rel) => !current.has(rel)),
	);
}
