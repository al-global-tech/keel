import { existsSync } from "node:fs";
import { normalizePathKey } from "../projects-schema.js";
import { ledgerBootId, type LedgerRunRecord, type SubagentLedger } from "../subagent-ledger.js";
import { readSubagentLinkFromFile, sessionIdFromSessionFile } from "../subagent-link.js";
import type { SubagentRegistry } from "../domains/subagents/registry.js";
import type { SubagentSpawnSpec } from "../domains/subagents/host.js";
import type { SubagentResumeResult } from "../subagents.js";
import type { Conversation } from "../kernel/conversation/index.js";
import type { ClientRuntime } from "./client-runtime.js";
import type { SessionRegistry } from "./session-registry.js";

export interface ManagedSubagentDeps {
	runtime: ClientRuntime;
	registry: SubagentRegistry;
	sessions: SessionRegistry;
	now: () => number;
	ledgerFor: (owner: ClientRuntime) => SubagentLedger | undefined;
	spawnChild: (spec: SubagentSpawnSpec) => Promise<string>;
	reopenRun: (conversationId: string, reason: "resume" | "continuation") => void;
}

export function createManagedSubagentOps(deps: ManagedSubagentDeps) {
	const { runtime, registry, sessions, now, ledgerFor, spawnChild, reopenRun } = deps;

	const convBySessionFileLoose = (file: string | undefined): Conversation | undefined => {
		if (!file) return undefined;
		const key = normalizePathKey(file);
		return runtime.registry
			.list()
			.find(
				(c) =>
					typeof c.meta.sessionFile === "string" && c.meta.sessionFile && normalizePathKey(c.meta.sessionFile) === key,
			);
	};

	const VOLATILE_CONV_ID = /^c-\d+$/;
	const isVolatileConvId = (id: string): boolean => typeof id === "string" && VOLATILE_CONV_ID.test(id);
	const isTrustedParentRunId = (rec: LedgerRunRecord | undefined, id: string | undefined): boolean =>
		typeof id === "string" && id.length > 0 && (!isVolatileConvId(id) || rec?.bootId === ledgerBootId());
	const convMatchesSessionId = (conv: Conversation | undefined, sessionId: string | undefined): boolean => {
		if (!conv || !sessionId) return false;
		if (conv.id === sessionId) return true;
		const file = conv.meta?.sessionFile;
		return typeof file === "string" && sessionIdFromSessionFile(file) === sessionId;
	};
	const linkParentIdOf = (link: ReturnType<typeof readSubagentLinkFromFile>): string | undefined => {
		if (!link) return undefined;
		const stable =
			link.parentSessionId ??
			(link.parentSessionFile
				? (sessionIdFromSessionFile(link.parentSessionFile) ?? link.parentSessionFile)
				: undefined);
		if (stable) return stable;
		return link.parentConvId && !isVolatileConvId(link.parentConvId) ? link.parentConvId : undefined;
	};

	const parentConvOfLedgerRecord = (rec: LedgerRunRecord | undefined): Conversation | undefined => {
		if (!rec) return undefined;
		const byFile = convBySessionFileLoose(rec.parentSessionFile);
		if (byFile) return byFile;
		const link = rec.sessionFile ? readSubagentLinkFromFile(rec.sessionFile) : undefined;
		if (link) {
			if (link.parentSessionId) {
				const hit = runtime.registry.list().find((c) => convMatchesSessionId(c, link.parentSessionId));
				if (hit) return hit;
			}
			if (link.parentSessionFile) {
				const hit = convBySessionFileLoose(link.parentSessionFile);
				if (hit) return hit;
				const fileSid = sessionIdFromSessionFile(link.parentSessionFile);
				if (fileSid) {
					const bySid = runtime.registry.list().find((c) => convMatchesSessionId(c, fileSid));
					if (bySid) return bySid;
				}
			}
			if (link.parentConvId && !isVolatileConvId(link.parentConvId)) {
				const hit = runtime.registry.get(link.parentConvId);
				if (hit) return hit;
			}
		}
		if (rec.parentRunId && isTrustedParentRunId(rec, rec.parentRunId)) {
			const hit = runtime.registry.get(rec.parentRunId);
			if (hit) return hit;
		}
		return undefined;
	};

	const registryStateOfLedger = (state: LedgerRunRecord["state"]): "done" | "failed" | "stopped" =>
		state === "done" ? "done" : state === "failed" ? "failed" : "stopped";

	const rehydrateRecord = async (
		rec: LedgerRunRecord | undefined,
		parent?: Conversation,
	): Promise<Conversation | undefined> => {
		if (!rec?.sessionFile || !existsSync(rec.sessionFile)) return undefined;
		const uuid = sessionIdFromSessionFile(rec.sessionFile);
		const existing =
			runtime.registry.get(rec.runId) ??
			convBySessionFileLoose(rec.sessionFile) ??
			(uuid ? runtime.registry.get(uuid) : undefined);
		if (existing) return existing;

		const link = parent ? undefined : readSubagentLinkFromFile(rec.sessionFile);
		const linkParentId = linkParentIdOf(link);
		const ledgerParentId = rec.parentRunId && isTrustedParentRunId(rec, rec.parentRunId) ? rec.parentRunId : undefined;
		const parentId = parent?.id ?? linkParentId ?? ledgerParentId;
		let conv: Conversation;
		try {
			conv = runtime.openBackgroundConversation({
				id: rec.runId,
				kind: "child",
				...(parentId ? { parentId } : {}),
				sessionFile: rec.sessionFile,
				title: rec.title || rec.runId,
				cwd: rec.cwd || parent?.meta.cwd || runtime.cwd,
				...(Number.isFinite(rec.createdAt) ? { createdAt: rec.createdAt } : {}),
			});
		} catch {
			return undefined;
		}
		try {
			if (!registry.get(conv.id)) {
				registry.register({
					id: conv.id,
					parentId: parentId ?? "",
					title: conv.meta.title,
					type: rec.type || "general",
					prompt: rec.prompt || rec.title || rec.runId,
				});
				registry.settle(conv.id, {
					state: registryStateOfLedger(rec.state),
					...(rec.error ? { error: rec.error } : {}),
				});
			}
		} catch {

		}
		try {
			await (runtime.options.sessions ?? sessions).ensure(conv);
		} catch {

		}
		return conv;
	};

	const reviveConversation = async (id: string): Promise<Conversation | undefined> => {
		if (typeof id !== "string" || !id.trim()) return undefined;
		const hit = runtime.registry.get(id);
		if (hit) return hit;
		const ledger = ledgerFor(runtime);
		if (!ledger) return undefined;
		try {
			await ledger.ready();
		} catch {
			return undefined;
		}
		let rec = ledger.read(id);
		if (!rec)
			rec = ledger
				.list({})
				.find((r) => typeof r.sessionFile === "string" && sessionIdFromSessionFile(r.sessionFile) === id);
		if (!rec || !rec.sessionFile || rec.state === "dismissed" || !existsSync(rec.sessionFile)) return undefined;
		const conv = await rehydrateRecord(rec, parentConvOfLedgerRecord(rec));
		if (conv) runtime.pushConversations();
		return conv;
	};

	const rehydrateChildren = async (onlyParentId?: string): Promise<string[]> => {
		const ledger = ledgerFor(runtime);
		if (!ledger) return [];
		try {
			await ledger.ready();
		} catch {
			return [];
		}
		const made: string[] = [];
		const openCwds = new Set(runtime.registry.list().map((c) => normalizePathKey(c.meta.cwd)));
		for (const rec of ledger.list({})) {
			if (!rec.sessionFile || rec.state === "dismissed" || !existsSync(rec.sessionFile)) continue;

			if (rec.cwd && openCwds.size > 0 && !openCwds.has(normalizePathKey(rec.cwd))) continue;
			if (registry.get(rec.runId) || runtime.registry.get(rec.runId) || convBySessionFileLoose(rec.sessionFile))
				continue;
			const parent = parentConvOfLedgerRecord(rec);
			if (!parent || (onlyParentId && parent.id !== onlyParentId)) continue;
			const conv = await rehydrateRecord(rec, parent);
			if (conv?.id === rec.runId) made.push(conv.id);
		}
		if (made.length > 0) runtime.pushConversations();
		return made;
	};

	const listLedgerRuns = async (opts?: { limit?: number; selfId?: string }): Promise<LedgerRunRecord[]> => {
		const ledger = ledgerFor(runtime);
		if (!ledger) return [];
		await ledger.ready();
		const all = ledger.list({ live: false });
		const selfId = typeof opts?.selfId === "string" && opts.selfId.trim() ? opts.selfId : "";
		let matched = all;
		if (selfId) {
			const selfConv = runtime.registry.get(selfId);
			const selfFileKey = selfConv?.meta.sessionFile ? normalizePathKey(selfConv.meta.sessionFile) : "";
			const selfSid = sessionIdFromSessionFile(selfConv?.meta.sessionFile);
			const selfIdKey = selfId.toLowerCase();
			matched = all.filter((rec) => {
				if (rec.parentSessionFile) return selfFileKey !== "" && normalizePathKey(rec.parentSessionFile) === selfFileKey;
				if (
					rec.parentRunId &&
					(rec.parentRunId === selfId || (selfSid && rec.parentRunId.toLowerCase() === selfSid)) &&
					isTrustedParentRunId(rec, rec.parentRunId)
				)
					return true;
				const link = rec.sessionFile ? readSubagentLinkFromFile(rec.sessionFile) : undefined;
				if (!link) return false;
				if (
					link.parentSessionId &&
					(link.parentSessionId.toLowerCase() === selfIdKey ||
						(selfSid && link.parentSessionId.toLowerCase() === selfSid))
				)
					return true;
				if (link.parentSessionFile && selfFileKey && normalizePathKey(link.parentSessionFile) === selfFileKey)
					return true;
				if (link.parentConvId === selfId && !isVolatileConvId(link.parentConvId)) return true;
				return false;
			});
		}
		return matched.slice(0, opts?.limit ?? 50);
	};

	const resumeRun = async (selfId: string, runId: string, message?: string): Promise<SubagentResumeResult> => {
		const ledger = ledgerFor(runtime);
		const rec = ledger?.read(runId);
		if (!rec || rec.state === "dismissed") return { ok: false, error: "not_found" };
		if (rec.resumedBy) return { ok: false, error: "already_resumed", runId: rec.resumedBy };
		if (registry.get(runId)?.state === "running") return { ok: false, error: "running" };
		const selfConv = runtime.registry.get(selfId);
		if (!selfConv) return { ok: false, error: "parent_missing" };
		const parent = parentConvOfLedgerRecord(rec);
		const belongs = parent
			? parent.id === selfId
			: rec.parentRunId === selfId && isTrustedParentRunId(rec, rec.parentRunId);
		if (!belongs) return { ok: false, error: "parent_missing" };
		const text =
			message?.trim() || "（续跑）接上你上一轮的上下文，继续完成剩下的工作；如果已全部完成，简要复述最终结论即可。";

		if (rec.sessionFile) {
			const conv = await rehydrateRecord(rec, parent ?? selfConv);
			if (conv) {
				let opened = runtime.options.sessions?.get(conv.id);
				if (!opened) {
					try {
						opened = await runtime.options.sessions?.ensure(conv);
					} catch {
						opened = undefined;
					}
				}
				if (opened) {
					const receipt = await runtime.turns.deliver(conv, opened.session, text, {
						onBeforeStart: () => reopenRun(conv.id, "resume"),
						park: runtime.parkTurn,
					});
					if (receipt?.state === "missed")
						return {
							ok: false,
							error: "missed",
							runId,
							convId: conv.id,
							previousState: rec.state,
						};
					return {
						ok: true,
						runId,
						convId: conv.id,
						mode: "continue",
						previousState: rec.state,
						sessionFile: rec.sessionFile,
					};
				}
			}
		}

		const progress = rec.outputTail?.trim();
		const prompt = [rec.prompt, progress ? `[已知进度 / Known progress]\n${progress}` : "", message?.trim()]
			.filter((part) => part && part.trim())
			.join("\n\n");
		if (!prompt) return { ok: false, error: "Nothing to resume: the run has no prompt." };
		const convId = await spawnChild({
			prompt,
			type: rec.type || "general",
			cwd: rec.cwd || runtime.registry.activeConv()?.meta.cwd || "",
			parentId: selfId,
			...(rec.template ? { templateName: rec.template } : {}),
			...(rec.model ? { model: rec.model } : {}),
			...(rec.thinking ? { thinking: rec.thinking } : {}),
		});
		ledger?.markResumed(runId, convId);
		return {
			ok: true,
			runId,
			convId,
			mode: "relaunch",
			previousState: rec.state,
			...(rec.sessionFile ? { sessionFile: rec.sessionFile } : {}),
		};
	};

	return {
		rehydrate: rehydrateChildren,
		revive: reviveConversation,
		listLedgerRuns,
		resumeRun,
	};
}
