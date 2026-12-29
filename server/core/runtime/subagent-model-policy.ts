export type SubagentModelSource = "explicit" | "default" | "parent";

export interface SubagentModelSelectionInput {
	requestedModel?: string | null;
	templateModel?: string | null;
	defaultModel?: string | null;
	parentModel?: string | null;
}

export interface SubagentModelApplyResult {
	appliedModel: string | null;
	source: SubagentModelSource | null;
}

export function normalizeSubagentModelId(raw: string | null | undefined): string | null {
	const trimmed = raw?.trim();
	if (!trimmed || trimmed === "default") return null;
	return trimmed;
}

export interface ApplySubagentModelPolicyOptions {
	input: SubagentModelSelectionInput;
	tryApply(modelId: string, source: SubagentModelSource): Promise<void>;
	onFallbackWarning(source: "default" | "parent", modelId: string, error: unknown): void;
}

export async function applySubagentModelPolicy(
	opts: ApplySubagentModelPolicyOptions,
): Promise<SubagentModelApplyResult> {
	const { input, tryApply, onFallbackWarning } = opts;
	const explicitId = normalizeSubagentModelId(input.requestedModel) ?? normalizeSubagentModelId(input.templateModel);
	if (explicitId) {
		await tryApply(explicitId, "explicit");
		return { appliedModel: explicitId, source: "explicit" };
	}

	const defaultId = normalizeSubagentModelId(input.defaultModel);
	const parentId = normalizeSubagentModelId(input.parentModel);

	if (defaultId) {
		try {
			await tryApply(defaultId, "default");
			return { appliedModel: defaultId, source: "default" };
		} catch (error) {
			onFallbackWarning("default", defaultId, error);
		}
	}

	if (parentId && parentId !== defaultId) {
		try {
			await tryApply(parentId, "parent");
			return { appliedModel: parentId, source: "parent" };
		} catch (error) {
			onFallbackWarning("parent", parentId, error);
		}
	}

	return { appliedModel: null, source: null };
}
