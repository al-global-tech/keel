import { homedir } from "node:os";
import { stat } from "node:fs/promises";
import { join, resolve } from "node:path";
import type { ConversationId } from "../../contracts/ids.js";
import type { WorkspacePort } from "../../contracts/files.js";
import type { WorkspaceHostPort, WorkspaceTarget } from "../../contracts/workspace.js";
import type { Conversation, ConversationRegistry } from "../../kernel/conversation/index.js";
import { isRemoteWorkspaceUri } from "../../remote-workspace.js";
import { displacePrevious, rebindSession, type RebindFrames, type RebindSessions } from "./rebind.js";

export interface WorkspaceRootsStore {
	getRoots(cwd: string): readonly string[];
	saveRoots(cwd: string, roots?: readonly string[]): readonly string[];
}

export interface WorkspaceSwitcherOptions {
	registry: ConversationRegistry<Conversation>;
	sessions: RebindSessions;
	frames: RebindFrames;
	createConversation(init: { cwd: string }): Conversation;
	onActivated?(conversationId: ConversationId): void;

	cwd(): string;

	roots(): readonly string[];
	setWorkspace(cwd: string, roots: readonly string[]): void;
	store?: WorkspaceRootsStore;

	host?: WorkspaceHostPort;
	notice(level: "info" | "warning" | "error", text: string, textEn: string): void;

	progress?(
		kind: "cwd" | "session",
		target: string,
		phase: "done" | "error",
		text: string,
		textEn: string,
		code?: string,
	): void;

	refreshFiles?(): void | Promise<void>;

	shouldRetainPrevious?(conversation: Conversation): boolean;

	markPrompted?(conversationId: ConversationId): void;

	openRecentSession?(): boolean;

	mostRecentSession?(cwd: string): Promise<string | undefined>;

	sessionOwner?(file: string): { connected?: boolean; isStreaming?: boolean } | undefined;
}

function isSessionHeldError(error: unknown): boolean {
	return (
		error instanceof Error &&
		(error.name === "SessionHeldError" || (error as { code?: unknown }).code === "session_held")
	);
}

export function workspaceSwitchFailure(error: unknown): { text: string; textEn: string } {
	const reason = (error as Error)?.message ?? String(error);
	return { text: `切换工作目录失败：${reason}`, textEn: `Failed to switch workspace: ${reason}` };
}

function sameRoots(a: readonly string[], b: readonly string[]): boolean {
	return a.length === b.length && a.every((value, index) => value === b[index]);
}

async function defaultResolveTarget(input: string, from: string): Promise<WorkspaceTarget> {
	const trimmed = input.trim();
	if (!trimmed) throw new Error("路径为空");
	if (isRemoteWorkspaceUri(trimmed)) throw new Error("远程工作区需要宿主适配器解析会话目录");
	const home = homedir();
	const base = isRemoteWorkspaceUri(from) ? home : from;
	const expanded =
		trimmed === "~" || trimmed.startsWith("~/") || trimmed.startsWith("~\\") ? join(home, trimmed.slice(1)) : trimmed;
	const abs = resolve(base, expanded);
	const info = await stat(abs);
	if (!info.isDirectory()) throw new Error("路径不是目录");
	return { cwd: abs };
}

export function createWorkspaceSwitcher(options: WorkspaceSwitcherOptions): WorkspacePort {
	const rebindCtx = {
		registry: options.registry,
		sessions: options.sessions,
		frames: options.frames,
		createConversation: (init: { cwd: string }) => options.createConversation(init),
		...(options.onActivated ? { onActivated: options.onActivated } : {}),
		...(options.shouldRetainPrevious ? { shouldRetainPrevious: options.shouldRetainPrevious } : {}),
		...(options.markPrompted ? { markPrompted: options.markPrompted } : {}),
		notice: options.notice,
	};

	const resumeTarget = async (target: WorkspaceTarget, allowRecent = true): Promise<string | undefined> => {
		if (!allowRecent || options.openRecentSession?.() !== true) return undefined;
		const recent = await options.mostRecentSession?.(target.cwd);
		if (!recent) return undefined;
		const owner = options.sessionOwner?.(recent);
		if (owner) {
			const status = owner.isStreaming ? "正在运行" : owner.connected ? "已打开" : "已占用";
			const statusEn = owner.isStreaming ? "is running" : owner.connected ? "is open" : "is held";
			options.notice(
				"info",
				`该项目的最近会话${status}（由另一客户端持有），已为您新建空白对话`,
				`The most recent session for this project ${statusEn} by another client; started a blank conversation instead.`,
			);
			return undefined;
		}
		return recent;
	};

	const switchWorkspace = async (target: WorkspaceTarget, switchOptions?: { openRecent?: boolean }): Promise<void> => {
		const previousCwd = options.cwd();
		const previousRoots = [...options.roots()];
		const roots = options.store?.getRoots(target.cwd) ?? [];
		options.setWorkspace(target.cwd, roots);
		try {

			const recent = await resumeTarget(target, switchOptions?.openRecent !== false).catch(() => undefined);
			const existing = recent ? options.registry.bySessionFile(recent) : undefined;
			if (existing) {

				const previous = options.registry.activeConv();
				if (previous && previous.id !== existing.id) displacePrevious(rebindCtx, previous);
				options.registry.activate(existing.id);
				options.onActivated?.(existing.id);
				options.frames.flush(true);
				options.frames.pushConversations?.();
				void options.frames.pushSessions?.();
				void options.frames.pushProjects?.();
			} else {
				try {
					await rebindSession(rebindCtx, {
						cwd: target.cwd,
						...(target.sessionCwd ? { sessionCwd: target.sessionCwd } : {}),
						...(recent ? { sessionFile: recent } : {}),
					});
				} catch (error) {

					if (!recent || !isSessionHeldError(error)) throw error;
					options.notice(
						"info",
						"该项目的最近会话刚被另一客户端占用，已为您新建空白对话",
						"The most recent session for this project was just claimed by another client; started a blank conversation instead.",
					);
					await rebindSession(rebindCtx, {
						cwd: target.cwd,
						...(target.sessionCwd ? { sessionCwd: target.sessionCwd } : {}),
					});
				}

				void options.frames.pushSessions?.();
			}
		} catch (error) {
			options.setWorkspace(previousCwd, previousRoots);

			options.frames.flush(true);
			throw error;
		}
		try {
			await options.host?.onChanged?.(target.cwd, roots);
		} catch (error) {
			options.notice(
				"warning",
				`工作目录已切换，但宿主收尾失败：${(error as Error).message}`,
				`Workspace switched, but host post-processing failed: ${(error as Error).message}`,
			);
		}
		options.progress?.(
			"cwd",
			target.cwd,
			"done",
			`已切换到工作目录：${target.cwd}`,
			`Switched to directory: ${target.cwd}`,
		);

		void options.refreshFiles?.();
	};

	return {

		setCwd(path: string, setCwdOptions?: { openRecent?: boolean }): Promise<void> {
			const from = options.cwd();
			const resolveTarget = options.host?.resolveTarget ?? defaultResolveTarget;
			return resolveTarget(path, from)
				.then(async (target) => {
					if (target.cwd === from) {
						options.notice("info", `已在工作目录：${target.cwd}`, `Already in directory: ${target.cwd}`);
						options.frames.flush(false);
						return;
					}
					await switchWorkspace(target, setCwdOptions);
				})
				.catch((error: unknown) => {

					const { text, textEn } = workspaceSwitchFailure(error);
					options.progress?.("cwd", path.trim(), "error", text, textEn);
					throw error;
				});
		},

		async setWorkspaceRoots(roots?: string[]): Promise<void> {
			const cwd = options.cwd();
			const before = options.store?.getRoots(cwd) ?? [...options.roots()];
			const saved = options.store
				? (options.store.saveRoots(cwd, roots ?? []), options.store.getRoots(cwd))
				: [...(roots ?? [])];

			if (sameRoots(before, saved)) return;
			options.setWorkspace(cwd, saved);
			try {
				await options.host?.onChanged?.(cwd, saved);
			} catch (error) {
				options.notice(
					"warning",
					`额外工作区根已保存，但宿主收尾失败：${(error as Error).message}`,
					`Workspace roots saved, but host post-processing failed: ${(error as Error).message}`,
				);
			}
			options.frames.flush(false);
		},
	};
}
