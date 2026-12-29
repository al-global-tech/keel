import type { ClientMessage, UiPendingQuestion, UiQueuedQuestion } from "./types";

export type QuestionQueueMode = "queue" | "all" | "manual";

export function questionNavigation(question: QueueQuestion): ClientMessage | undefined {

	if (question.owner) return { type: "navigate_question", id: question.id, owner: question.owner };
	const id = question.conversationId ?? question.rootConversationId;
	return id ? { type: "switch_conversation", id } : undefined;
}

export function questionWaitTime(createdAt: number, now: number): string | undefined {
	if (!Number.isFinite(createdAt) || createdAt <= 0) return undefined;
	const ts = now > 1e12 && createdAt > 1e9 && createdAt < 1e11 ? createdAt * 1000 : createdAt;
	const diffMs = Math.max(0, now - ts);
	if (diffMs > 30 * 24 * 3600 * 1000) return undefined;
	const seconds = Math.floor(diffMs / 1000);
	const minutes = Math.floor(seconds / 60);
	const tail = String(seconds % 60).padStart(2, "0");
	return minutes < 60
		? `${minutes}:${tail}`
		: `${Math.floor(minutes / 60)}:${String(minutes % 60).padStart(2, "0")}:${tail}`;
}
export type QueueQuestion = UiPendingQuestion & {
	owner?: string;
	rootConversationId?: string;
	cwd?: string;
	createdAt: number;
	audience?: "user" | "parent";
};

type RemoteQuestion = UiPendingQuestion & { owner: string; convId: string };

export function resolveQuestionQueue(
	queue: UiQueuedQuestion[] | null,
	question: UiPendingQuestion | null,
	remoteQuestion: RemoteQuestion | null,
	globalQuestions: UiPendingQuestion[] = [],
	sharedOwner?: string,
): QueueQuestion[] {
	const global = globalQuestions.map((q) => ({
		...q,
		global: true,
		audience: "user" as const,
		createdAt: q.createdAt ?? 0,
	}));
	const merge = (local: QueueQuestion[]) => mergeOwnedPending(local, global, sharedOwner);
	if (queue !== null) {
		const queued = queue.filter((q) => q.audience === "user");

		const hasQuestion =
			question !== null &&
			(queued.some((q) => q.id === question.id && (!sharedOwner || !q.owner || q.owner === sharedOwner)) ||
				global.some((q) => q.id === question.id && (!sharedOwner || !q.owner || q.owner === sharedOwner)));
		const local =
			question && !hasQuestion
				? [...queued, { ...question, createdAt: question.createdAt ?? 0, audience: "user" as const }]
				: queued;
		return merge(local);
	}
	const result: QueueQuestion[] = [];
	for (const fallback of [
		question && { ...question, createdAt: 0, audience: "user" as const },
		remoteQuestion && {
			...remoteQuestion,
			conversationId: remoteQuestion.convId,
			createdAt: 0,
			audience: "user" as const,
		},
	]) {
		if (!fallback) continue;
		const matches = (q: QueueQuestion) =>
			q.id === fallback.id &&
			("owner" in fallback
				? q.owner === fallback.owner
				: !fallback.conversationId || q.conversationId === fallback.conversationId);
		if (!result.some(matches)) result.push(fallback);
	}
	return merge(result);
}

export function mergeOwnedPending<T extends { id: string; owner?: string; global?: boolean }>(
	local: T[],
	global: T[],
	sharedOwner?: string,
): T[] {
	const merged = new Map<string, T>();
	for (const entry of [
		...local.map((item) => (sharedOwner && !item.owner ? { ...item, owner: sharedOwner, global: true } : item)),
		...global,
	]) {
		merged.set(JSON.stringify([entry.owner ?? "", entry.id]), entry);
	}
	return [...merged.values()];
}

export function questionQueueKey(question: QueueQuestion): string {
	return JSON.stringify([question.owner ?? "", question.conversationId ?? "", question.id]);
}

export function questionProjectLabel(question: { cwd?: string }, currentCwd?: string | null): string | undefined {
	const strip = (path: string) => {
		const trimmed = path.replace(/[\\/]+$/, "");
		return /^[a-zA-Z]:/.test(trimmed) ? trimmed.toLowerCase() : trimmed;
	};
	const cwd = question.cwd ? strip(question.cwd) : "";
	const current = currentCwd ? strip(currentCwd) : "";
	if (!cwd || !current || cwd === current) return undefined;
	return cwd.split(/[\\/]/).filter(Boolean).pop() ?? cwd;
}

export function isCurrentQuestion(question: QueueQuestion, activeConversationId?: string | null): boolean {
	return (
		!!activeConversationId &&
		(question.conversationId === activeConversationId || question.rootConversationId === activeConversationId)
	);
}

export function automaticQuestion(
	questions: QueueQuestion[],
	activeConversationId: string | null | undefined,
	mode: QuestionQueueMode,
	deferred: ReadonlySet<string>,
): QueueQuestion | undefined {
	if (mode === "manual") return undefined;
	return questions.find(
		(q) =>
			!deferred.has(questionQueueKey(q)) &&
			(q.global || mode === "all" || q.conversationId === activeConversationId || !q.conversationId),
	);
}
