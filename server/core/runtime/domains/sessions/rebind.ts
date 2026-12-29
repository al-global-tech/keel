import type { ConversationId, SessionFile } from "../../contracts/ids.js";
import type { Conversation, ConversationKind, ConversationRegistry } from "../../kernel/conversation/index.js";

export interface RebindSessions {
	ensure(conversation: Conversation, options?: { cwd?: string }): Promise<unknown>;
	close(conversationId: ConversationId): void;
}

export interface RebindFrames {

	flush(forceFull?: boolean): void;
	pushSessions?(): void | Promise<void>;
	pushProjects?(): void | Promise<void>;

	pushConversations?(): void;

	resendSessionRows?(): void;
}

export type RebindNotice = (level: "info" | "warning" | "error", text: string, textEn: string) => void;

export interface RebindContext {
	registry: ConversationRegistry<Conversation>;
	sessions: RebindSessions;
	frames: RebindFrames;

	createConversation(init: RebindConversationInit): Conversation;

	onActivated?(conversationId: ConversationId): void;
	notice?: RebindNotice;

	shouldRetainPrevious?(conversation: Conversation): boolean;

	inFlight?(conversation: Conversation): boolean;

	markPrompted?(conversationId: ConversationId): void;

	restoreNativeCli?(conversation: Conversation, sessionFile: string): Promise<boolean>;
}

export interface RebindConversationInit {
	cwd: string;
	sessionFile?: SessionFile;
	kind?: ConversationKind;
	parentId?: ConversationId;
	title?: string;
}

export interface RebindRequest {

	cwd: string;

	sessionCwd?: string;

	sessionFile?: SessionFile;

	meta?: { kind?: ConversationKind; parentId?: ConversationId; title?: string };

	prepare?(conversation: Conversation): Promise<void>;
}

export interface RebindResult {
	conversation: Conversation;

	displaced?: Conversation;
}

function retire(conversation: Conversation): void {
	if (conversation.phase === "retired") return;
	if (conversation.phase !== "retiring") conversation.retire();
	conversation.finishRetire();
}

export type DisplaceContext = Pick<
	RebindContext,
	"registry" | "sessions" | "shouldRetainPrevious" | "markPrompted" | "notice" | "inFlight"
>;

export function displacePrevious(ctx: DisplaceContext, conversation: Conversation): boolean {
	if (ctx.shouldRetainPrevious?.(conversation) === true) {

		if (ctx.inFlight?.(conversation) === true && conversation.phase !== "running") {
			const title = conversation.meta.title;
			ctx.notice?.(
				"info",
				`「${title}」的消息正在投递，已为你保留该对话`,
				`"${title}" is still sending your message — kept in the running list`,
			);
		}
		return true;
	}
	retire(conversation);
	ctx.registry.remove(conversation.id);
	ctx.sessions.close(conversation.id);
	return false;
}

export async function rebindSession(ctx: RebindContext, request: RebindRequest): Promise<RebindResult> {
	const previousId = ctx.registry.activeId();
	const previous = previousId ? ctx.registry.get(previousId) : undefined;

	let candidate: Conversation | undefined;
	try {
		candidate = ctx.createConversation({
			cwd: request.cwd,
			...(request.sessionFile ? { sessionFile: request.sessionFile } : {}),
			...(request.meta?.kind ? { kind: request.meta.kind } : {}),
			...(request.meta?.parentId ? { parentId: request.meta.parentId } : {}),
			...(request.meta?.title ? { title: request.meta.title } : {}),
		});
		await request.prepare?.(candidate);
		const restoredCli =
			request.sessionFile && !request.meta?.kind ? await ctx.restoreNativeCli?.(candidate, request.sessionFile) : false;
		if (!restoredCli) {
			await ctx.sessions.ensure(candidate, request.sessionCwd ? { cwd: request.sessionCwd } : undefined);
		}
	} catch (error) {

		if (candidate) {
			ctx.sessions.close(candidate.id);
			retire(candidate);
			ctx.registry.remove(candidate.id);
		}
		if (previousId) ctx.registry.activate(previousId);
		ctx.frames.flush(true);
		throw error;
	}

	const replaced = previous !== undefined && previous.id !== candidate.id;
	const retained = replaced && previous !== undefined ? displacePrevious(ctx, previous) : false;
	ctx.registry.activate(candidate.id);
	ctx.onActivated?.(candidate.id);
	ctx.frames.flush(true);
	ctx.frames.pushConversations?.();
	void ctx.frames.pushProjects?.();

	return { conversation: candidate, ...(replaced && !retained ? { displaced: previous } : {}) };
}
