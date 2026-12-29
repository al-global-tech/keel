export const SNAPSHOT_INTERVAL_MS = 60;

export type SnapshotKind = "full" | "delta" | "skip";

export type SnapshotReason = "forced" | "no-baseline" | "conversation-changed" | "unchanged" | "appended";

export interface SnapshotPlanInput {

	lastRev: number;

	rev: number;

	changed: boolean;

	sameConversation: boolean;

	forceFull: boolean;
}

export interface SnapshotPlan {
	kind: SnapshotKind;

	rev: number;
	reason: SnapshotReason;
}

export function planSnapshot(input: SnapshotPlanInput): SnapshotPlan {
	const { rev } = input;
	if (input.forceFull) return { kind: "full", rev, reason: "forced" };
	if (input.lastRev <= 0) return { kind: "full", rev, reason: "no-baseline" };
	if (!input.sameConversation) return { kind: "full", rev, reason: "conversation-changed" };
	if (!input.changed) return { kind: "skip", rev, reason: "unchanged" };
	return { kind: "delta", rev, reason: "appended" };
}
