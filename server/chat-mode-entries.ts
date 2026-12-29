export const MODE_ENTRY_TYPES = {
	plan: "plan/mode",
	delegate: "delegate/mode",
	permission: "permission/preset",
} as const;

export type ModeEntryResult = "ok" | "transient" | "failed";

export type ModeEntryKind = keyof typeof MODE_ENTRY_TYPES;

interface BranchEntry {
	id?: unknown;
	type?: unknown;
	customType?: unknown;
	data?: unknown;
}

function branchEntries(sm: unknown): BranchEntry[] | null {
	const mgr = sm as { getBranch?: () => unknown } | undefined;
	if (typeof mgr?.getBranch !== "function") return null;
	try {
		const branch = mgr.getBranch();
		return Array.isArray(branch) ? (branch as BranchEntry[]) : null;
	} catch {
		return null;
	}
}

export function lastBranchEvent<T>(
	sm: unknown,
	match: (entry: { type?: unknown; customType?: unknown; data?: unknown }) => T | undefined,
): { value: T; sourceEntryId?: string } | null {
	const branch = branchEntries(sm);
	if (!branch) return null;
	for (let i = branch.length - 1; i >= 0; i--) {
		const entry = branch[i];
		if (!entry || typeof entry !== "object") continue;
		const value = match(entry);
		if (value === undefined) continue;
		return { value, sourceEntryId: typeof entry.id === "string" && entry.id ? entry.id : undefined };
	}
	return null;
}

export function readPlanModeFromSession(sm: unknown): boolean {
	const hit = lastBranchEvent<boolean>(sm, (entry) => {
		if (entry.type !== "custom" || entry.customType !== MODE_ENTRY_TYPES.plan) return undefined;
		const enabled = (entry.data as { enabled?: unknown } | undefined)?.enabled;
		return typeof enabled === "boolean" ? enabled : undefined;
	});
	return hit?.value ?? false;
}

export function readDelegateModeFromSession(sm: unknown): boolean {
	const hit = lastBranchEvent<boolean>(sm, (entry) => {
		if (entry.type !== "custom" || entry.customType !== MODE_ENTRY_TYPES.delegate) return undefined;
		const enabled = (entry.data as { enabled?: unknown } | undefined)?.enabled;
		return typeof enabled === "boolean" ? enabled : undefined;
	});
	return hit?.value ?? false;
}

export function appendModeEntry(sm: unknown, customType: string, data: Record<string, unknown>): ModeEntryResult {
	const manager = sm as
		{ appendCustomEntry?: (type: string, payload: unknown) => void; isPersisted?: () => boolean } | undefined;
	if (typeof manager?.appendCustomEntry !== "function") return "failed";
	let persistedBefore = true;
	try {
		persistedBefore = typeof manager.isPersisted === "function" ? manager.isPersisted() !== false : true;
	} catch {
		persistedBefore = true;
	}
	try {
		manager.appendCustomEntry(customType, data);
	} catch {
		return persistedBefore ? "failed" : "transient";
	}

	try {
		if (typeof manager.isPersisted === "function" && manager.isPersisted() === false) return "transient";
	} catch {

	}
	return "ok";
}

export interface ModeReceipt {
	level: "info" | "warning";
	text: string;
	textEn: string;
}

const MODE_NAMES = {
	plan: { zh: "计划模式", en: "plan mode" },
	delegate: { zh: "审查者模式", en: "reviewer mode" },
} as const;

export function modeEntryReceipt(kind: "plan" | "delegate", result: "transient" | "failed"): ModeReceipt {
	const name = MODE_NAMES[kind];
	if (result === "failed") {
		return {
			level: "warning",
			text: `${name.zh}没能写入对话记录（切换未生效）：重启或重载后会回到旧值。可重试一次。`,
			textEn: `${name.en} could not be written to the conversation transcript, so the switch did not take effect. Retry, or it will fall back to the old value after a restart.`,
		};
	}
	return {
		level: "info",
		text: `${name.zh}已在本次运行生效；该对话未落盘（临时/内联会话），所以不保存。`,
		textEn: `${name.en} applies to this run only; this conversation is not persisted (temporary/inline session), so the setting is not saved.`,
	};
}
