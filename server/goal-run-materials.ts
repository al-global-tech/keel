import {
	MATERIAL_LIMITS,
	mergeMaterialRefs,
	normalizeMaterials,
	persistMaterialBlobs,
	stageMaterials,
	type DroppedMaterial,
	type MaterialBlob,
	type MaterialRef,
} from "./material.js";
import { composeGoalMaterials } from "./goal-run-prompts.js";
import type { ServerMessage } from "../shared/protocol.js";

export interface GoalMaterialNotice {
	text: string;
	textEn: string;
}

export interface GoalMaterialBlobsResult {

	refs: string[] | undefined;

	dropped: DroppedMaterial[];
}

export async function applyGoalMaterialBlobs(
	base: string[] | undefined,
	blobs: MaterialBlob[] | undefined,
): Promise<GoalMaterialBlobsResult> {
	if (!Array.isArray(blobs) || blobs.length === 0) return { refs: base, dropped: [] };
	const { paths, dropped } = await persistMaterialBlobs(blobs);
	return { refs: mergeMaterialRefs(base, paths), dropped };
}

export function goalMaterialOverflowText(dropped: readonly DroppedMaterial[]): GoalMaterialNotice {
	const names = dropped.map((d) => d.value).join("、");
	return {
		text: `${names} 无法保存为目标材料（单张上限 ${Math.round(MATERIAL_LIMITS.maxBlobBytes / 1024 / 1024)}MB），已跳过。`,
		textEn: `${names} could not be saved as goal material (limit ${Math.round(MATERIAL_LIMITS.maxBlobBytes / 1024 / 1024)}MB each) and was skipped.`,
	};
}

export interface GoalRoundMaterials {

	block: string;

	notice: GoalMaterialNotice | null;
}

export async function planGoalRoundMaterials(input: {
	refs: string[] | undefined;
	goalCwd: string;
	execCwd: string;
}): Promise<GoalRoundMaterials> {
	const raw = input.refs ?? [];
	if (raw.length === 0) return { block: "", notice: null };
	const { materials, dropped } = await normalizeMaterials(raw, { cwd: input.goalCwd });
	let refs: MaterialRef[] = materials;
	let failed: Array<{ ref: string; reason: string }> = [];
	if (input.execCwd !== input.goalCwd) {
		const staged = await stageMaterials(materials, input.execCwd);
		refs = staged.staged;
		failed = staged.failed;
	}
	const composed = composeGoalMaterials(refs, failed, dropped);
	return { block: composed.block, notice: composed.notice };
}

export function createGoalMaterialReporter(
	emit: (msg: ServerMessage) => void,
): (key: string, notice: GoalMaterialNotice | null) => void {
	const reported = new Map<string, string>();
	return (key, notice) => {
		if (!notice) {
			reported.delete(key);
			return;
		}
		if (reported.get(key) === notice.text) return;
		reported.set(key, notice.text);
		console.warn(`[goal] materials skipped (${key}): ${notice.text}`);
		emit({ type: "notice", level: "warning", text: notice.text, textEn: notice.textEn });
	};
}
