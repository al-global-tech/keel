import { existsSync, readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { writeJsonAtomic } from "./atomic-file.js";
import { BUILTIN_MODULE_IDS, isBuiltinModule } from "../shared/builtin-modules.js";
import { isMaterialized, materializePlugin, type MaterializeOutcome } from "./plugin-materialize.js";
import { pluginCodeDir } from "./plugin-paths.js";

const ID_RE = /^[A-Za-z0-9_-]+$/;

async function preparePayload(dataDir: string, catalogPath: string, id: string): Promise<MaterializeOutcome> {
	return materializePlugin({
		id,
		sourceDir: join(dirname(catalogPath), id),
		targetDir: pluginCodeDir(dataDir, id),
	});
}

export async function prepareBundledPlugins(
	dataDir: string,
	catalogPath: string,
	overriddenIds = new Set<string>(),
): Promise<MaterializeOutcome[]> {
	const outcomes: MaterializeOutcome[] = [];
	for (const id of BUILTIN_MODULE_IDS) outcomes.push(await preparePayload(dataDir, catalogPath, id));

	const catalog: unknown = JSON.parse(readFileSync(catalogPath, "utf8"));
	if (!Array.isArray(catalog)) return outcomes;
	const optional = catalog.filter(
		(entry) =>
			entry &&
			entry.preinstall === true &&
			typeof entry.id === "string" &&
			ID_RE.test(entry.id) &&
			!isBuiltinModule(entry.id),
	);
	if (!optional.length) return outcomes;
	const receiptPath = join(dataDir, "bundled-plugin-installs.json");
	let initialized = new Set<string>();
	if (existsSync(receiptPath)) {

		const receipt: unknown = JSON.parse(readFileSync(receiptPath, "utf8"));
		if (
			!receipt ||
			typeof receipt !== "object" ||
			!("ids" in receipt) ||
			!Array.isArray(receipt.ids) ||
			!receipt.ids.every((id) => typeof id === "string" && ID_RE.test(id))
		) {
			throw new Error("Invalid bundled plugin installation receipt");
		}
		initialized = new Set(receipt.ids);
	}
	let changed = false;
	for (const entry of optional) {
		const id: string = entry.id;
		if (overriddenIds.has(id)) continue;
		const targetDir = pluginCodeDir(dataDir, id);
		if (initialized.has(id)) {

			if (!existsSync(targetDir) || isMaterialized(targetDir, id)) continue;
			const outcome = await preparePayload(dataDir, catalogPath, id);
			outcomes.push(outcome);
			if (outcome.status === "failed" || outcome.status === "source-invalid") {
				console.warn(`[plugins] 修复预装插件 ${id} 失败：${outcome.error ?? outcome.status}`);
			}
			continue;
		}
		const outcome = await preparePayload(dataDir, catalogPath, id);
		outcomes.push(outcome);
		if (outcome.status === "source-invalid" || outcome.status === "failed") continue;
		initialized.add(id);
		changed = true;
	}
	if (changed) await writeJsonAtomic(receiptPath, { version: 1, ids: [...initialized].sort() });
	return outcomes;
}
