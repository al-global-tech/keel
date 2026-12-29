import { randomUUID } from "node:crypto";
import { newConversationId } from "../kernel/conversation/new-id.js";
import { existsSync } from "node:fs";
import { dirname, isAbsolute, resolve as resolvePath } from "node:path";
import type { SubagentSnapshot, SubagentSteerReceipt } from "../subagents.js";
import { deriveSubagentActivity } from "../subagent-activity.js";
import type { TurnPromptDisposition } from "../contracts/session.js";
import { isSessionRetiredError } from "../domains/turns/feed.js";
import { SubagentRegistry, type SubagentRecord } from "../domains/subagents/registry.js";
import {
	createSubagentToolHost,
	type SubagentSnapshotSource,
	type SubagentSpawnSpec,
	type SubagentTemplateInfo,
} from "../domains/subagents/host.js";
import { createSubagentTool, type SubagentTool } from "../adapters/tools/subagent.js";
import { modelKeyOf } from "../domains/models/project-memory.js";
import { getSubagentLedger, ledgerBootId, type LedgerRunRecord } from "../subagent-ledger.js";
import { collectTranscriptFacts, verifyEvidence } from "../subagent-evidence.js";
import { conversationCommunication } from "../conversation-communication.js";
import { communicateFrom, type CommunicationHostBundle } from "./communication-host.js";
import { createSubagentNotices, type SubagentNoticeItem } from "../../../../shared/subagent-notices.js";
import { createSubagentSettlement } from "./subagent-settlement.js";
import { isRunKind, type Conversation } from "../kernel/conversation/index.js";
import type { ClientRuntime } from "./client-runtime.js";
import type { SessionRegistry } from "./session-registry.js";
import { createSubagentModelChoice } from "./subagent-model-choice.js";
import { resolveChildSessionDir, writeSpawnLineage } from "../subagent-lineage-write.js";
import { createManagedSubagentOps } from "./subagent-managed.js";
import { normalizePathKey } from "../projects-schema.js";
import { createSubagentLink, readSubagentLinkFromFile, sessionIdFromSessionFile } from "../subagent-link.js";

import { createExternalSubagentSupport, type ExternalSubagentBridge } from "./subagent-external.js";
import { createSubagentSnapshots } from "./subagent-snapshots.js";
export type { ExternalSubagentBridge };

export interface SubagentRuntimeOptions {
	runtime: ClientRuntime;
	sessions: SessionRegistry;
	now: () => number;
	fanoutMax?: number;
	depthMax?: number;
	registry?: SubagentRegistry;
	getRuntimes?: () => Iterable<ClientRuntime>;
	findRuntime?: (clientId: string) => ClientRuntime | undefined;

	communication?: CommunicationHostBundle;

	externalSubagents?: ExternalSubagentBridge;
}

function toWireState(state: SubagentRecord["state"] | undefined): SubagentSnapshot["state"] {
	if (state === "failed" || state === "stopped") return "canceled";
	return state ?? "running";
}
export interface SubagentRuntime {
	registry: SubagentRegistry;

	toolFor(conversationId: string | (() => string | undefined)): SubagentTool;

	settle(conversationId: string, outcome: "done" | "failed" | "stopped", error?: string): void;

	reopen(conversationId: string, reason?: "resume" | "continuation"): void;

	rehydrate(onlyParentId?: string): Promise<string[]>;

	revive(id: string): Promise<Conversation | undefined>;

	externalParentIds(): Set<string>;
}

export function createSubagentRuntime(options: SubagentRuntimeOptions): SubagentRuntime {
	const { runtime, sessions } = options;
	const registry =
		options.registry ??
		new SubagentRegistry({
			now: options.now,
			...(options.fanoutMax === undefined ? {} : { fanoutMax: options.fanoutMax }),
			...(options.depthMax === undefined ? {} : { depthMax: options.depthMax }),
		});

	const external = createExternalSubagentSupport({ runtime, bridge: options.externalSubagents });

	const isRun = (conv: Conversation): boolean => isRunKind(conv.meta.kind);

	const ownerOf = (convId: string): ClientRuntime => {
		if (runtime.registry.has(convId)) return runtime;
		for (const other of options.getRuntimes?.() ?? []) {
			if (other.registry.has(convId)) return other;
		}
		return runtime;
	};

	const templateRows = (): readonly SubagentTemplateInfo[] =>
		(runtime.options.settingsFrame?.()?.subagentTemplates() ?? [])
			.filter((template) => template.enabled)
			.map((template) => ({
				name: template.name,
				description: template.description,
				...(template.descriptionEn ? { descriptionEn: template.descriptionEn } : {}),
				...(template.model ? { model: template.model } : {}),
				...(template.thinkingLevel ? { thinkingLevel: template.thinkingLevel } : {}),
			}));

	const sendWarning = (text: string, textEn: string): void => {

		try {
			if (runtime.options.transport.isClosed()) return;
			runtime.options.transport.send({ type: "notice", level: "warning", text, textEn });
		} catch {

		}
	};

	const ledgerFor = (owner: ClientRuntime) => {
		const dataDir = owner.options?.stateStore?.()?.dataDir ?? runtime.options?.stateStore?.()?.dataDir;
		return dataDir ? getSubagentLedger(dataDir) : undefined;
	};

	const reopenRun = (conversationId: string, reason: "resume" | "continuation"): void => {
		const record = registry.get(conversationId);
		if (!record || record.state === "running") return;
		if (reason === "continuation" && record.state !== "stopped") return;
		registry.reopen(conversationId);
		const ledger = ledgerFor(ownerOf(conversationId));
		const existing = ledger?.read(conversationId);
		if (!ledger || !existing) return;
		ledger.upsert(
			{ ...existing, runId: conversationId, state: "running", updatedAt: options.now() },
			{ restart: true },
		);
		ledger.event(conversationId, "steer_restart");
	};

	const noticeOwners = new Map<string, { owner: ClientRuntime; runIds: Set<string> }>();
	const ownerForParent = (parentId: string): ClientRuntime => noticeOwners.get(parentId)?.owner ?? runtime;
	const ownerForRun = (runId: string): ClientRuntime | undefined => {
		for (const entry of noticeOwners.values()) if (entry.runIds.has(runId)) return entry.owner;
		return undefined;
	};

	const notices = createSubagentNotices({
		now: () => options.now(),
		deliver: (parentId, text) => ownerForParent(parentId).noteConversation(parentId, text),
		markNotified: (runId) => ledgerFor(ownerForRun(runId) ?? runtime)?.markNotified(runId),
		markNotifyFailed: (runId, reason) => ledgerFor(ownerForRun(runId) ?? runtime)?.markNotifyFailed(runId, reason),

		isNoticeSettled: (runId) => {
			const record = ledgerFor(ownerForRun(runId) ?? runtime)?.read(runId);
			return record?.notifiedAt !== undefined || record?.notifyError !== undefined;
		},
		warn: (text, textEn) => {

			try {
				if (runtime.options.transport.isClosed()) return;
				runtime.options.transport.send({ type: "notice", level: "warning", text, textEn });
			} catch {

			}
		},
	});

	const announceParentNotice = (owner: ClientRuntime, parentId: string, item: SubagentNoticeItem): void => {
		const entry = noticeOwners.get(parentId) ?? { owner, runIds: new Set<string>() };
		entry.owner = owner;
		entry.runIds.add(item.id);
		noticeOwners.set(parentId, entry);
		notices.announce({ parentId, isDisposed: () => owner.isDisposed?.() ?? false, item });
	};

	const settlement = createSubagentSettlement({
		registry,
		ledgerFor: (owner) => ledgerFor(owner),
		announce: announceParentNotice,
		now: () => options.now(),
	});

	const { applyModel, applyThinkingLevel } = createSubagentModelChoice({
		runtime,
		sessions,
		templateRows,
		sendWarning,
	});
	const snapshots = createSubagentSnapshots({
		runtime,
		registry,
		...(options.getRuntimes ? { getRuntimes: options.getRuntimes } : {}),
		external,
	});
	const findSubagentTarget = (id: string): { owner: ClientRuntime; conv?: Conversation } => {
		const own = runtime.registry.get(id);
		if (own) return { owner: runtime, conv: own };
		if (options.getRuntimes) {
			for (const other of options.getRuntimes()) {
				const otherConv = other.registry.get(id);
				if (otherConv) return { owner: other, conv: otherConv };
			}
		}
		return { owner: runtime };
	};

	const runSubagentTurn = (
		owner: ClientRuntime,
		childId: string,
		conv: Conversation,
		session: { getLastAssistantText?(): string | undefined },
		prompt: string,
	): void => {

		void owner.turns.start(conv, session as never, prompt).catch((error: unknown) => {
			settlement.settle(owner, childId, {
				state: "failed",
				error: error instanceof Error ? error.message : String(error),
				output: session.getLastAssistantText?.() ?? "",
				cwd: conv.meta.cwd,
			});
		});
	};

	const spawnChild = async (spec: SubagentSpawnSpec): Promise<string> => {
		const parentId = spec.parentId ?? runtime.activeConversationId();
		if (!parentId) throw new Error("子代理派发缺少父对话");
		registry.assertCanSpawn(parentId);

		let ownerRuntime = runtime;
		if (options.getRuntimes && !runtime.registry.has(parentId)) {
			for (const other of options.getRuntimes()) {
				if (other.registry.has(parentId)) {
					ownerRuntime = other;
					break;
				}
			}
		}

		const wantedEngine = typeof spec.extra?.engine === "string" ? spec.extra.engine.trim() : "";
		if (wantedEngine && wantedEngine !== "pi" && wantedEngine !== "keel") {
			return external.spawnForEngine(spec, wantedEngine, parentId);
		}
		const runId = newConversationId();
		const childSessionDir = resolveChildSessionDir({
			parentSessionFile: ownerRuntime.registry.get(parentId)?.meta.sessionFile,
			extraSessionDir: spec.extra?.sessionDir,
			spawnCwd: spec.cwd,
			fallbackCwd: runtime.cwd,
		});
		const child = ownerRuntime.openChildConversation({
			id: runId,
			parentId,
			title: spec.prompt.split("\n")[0]?.slice(0, 40) ?? spec.prompt.slice(0, 40),
			cwd: spec.cwd,
			...(childSessionDir ? { sessionDir: childSessionDir } : {}),

			...(spec.persist === false ? {} : { persist: true }),
		});
		registry.register({
			id: child.id,
			parentId,
			title: child.meta.title,
			type: spec.type,
			prompt: spec.prompt,
			...(spec.notifyOnDone === undefined ? {} : { notifyOnDone: spec.notifyOnDone }),
		});
		ledgerFor(ownerRuntime)?.upsert(
			{
				runId: child.id,
				parentRunId: parentId,
				parentSessionFile: ownerRuntime.registry.get(parentId)?.meta.sessionFile,
				cwd: child.meta.cwd,
				type: spec.type,
				title: child.meta.title,
				...(spec.templateName ? { template: spec.templateName } : {}),
				...(spec.model ? { model: spec.model } : {}),
				...(spec.thinking ? { thinking: spec.thinking } : {}),
				prompt: spec.prompt,
				state: "running",
				createdAt: options.now(),
				updatedAt: options.now(),
				bootId: "",

				persisted: !child.ephemeral,
			},
			{ restart: true },
		);
		try {
			const sessionRegistry = ownerRuntime.options.sessions ?? sessions;
			const opened = await sessionRegistry.ensure(child);
			writeSpawnLineage(registry, sessionRegistry, parentId, child, opened, spec.type, options.now());

			await applyModel(opened.session, ownerRuntime, parentId, spec);
			applyThinkingLevel(opened.session, parentId, spec);
			runSubagentTurn(ownerRuntime, child.id, child, opened.session, spec.prompt);
		} catch (error) {

			settlement.settle(
				ownerRuntime,
				child.id,
				{ state: "failed", error: String(error), cwd: child.meta.cwd },
				{ notify: false },
			);
			throw error;
		}
		return child.id;
	};

	const endSubagent = (id: string, outcome: { state: "stopped" } | { state: "failed"; error: string }): void => {
		const { owner } = findSubagentTarget(id);
		owner.options.sessions?.close(id);
		settlement.settle(owner, id, outcome);
	};

	const managed = createManagedSubagentOps({
		runtime,
		registry,
		sessions,
		now: options.now,
		ledgerFor,
		spawnChild,
		reopenRun,
	});
	const registryInput = external.wrapRegistry(registry);
	const host = createSubagentToolHost({
		registry: registryInput,
		snapshots,
		now: options.now,
		spawn: spawnChild,

		aliasesOf: (id) => {
			if (typeof id !== "string" || !id) return [];
			const out: string[] = [];
			const self = runtime.registry.get(id);
			if (self) {
				const sid = sessionIdFromSessionFile(self.meta?.sessionFile);
				if (sid && sid !== id) out.push(sid);
			}
			for (const c of runtime.registry.list()) {
				if (c.id !== id && sessionIdFromSessionFile(c.meta?.sessionFile) === id) out.push(c.id);
			}
			return out;
		},
		stop: async (id) => {
			if (external.handles(id)) return external.stop(id);
			endSubagent(id, { state: "stopped" });
		},
		fail: async (id, error) => {
			if (external.handles(id)) return external.stop(id);
			endSubagent(id, { state: "failed", error });
		},
		steer: async (id, message): Promise<SubagentSteerReceipt> => {
			const externalReceipt = await external.steer(id, message);
			if (externalReceipt) return externalReceipt;
			const { owner, conv } = findSubagentTarget(id);
			const opened = owner.options.sessions?.get(id);
			if (!conv || !conv.acceptsTurns || !opened) return { state: "missed" };
			if (typeof owner.turns.deliver === "function") {
				const receipt = await owner.turns.deliver(conv, opened.session, message, {

					onBeforeStart: () => reopenRun(id, "resume"),

					park: owner.parkTurn,
				});
				return { state: receipt.state === "started" ? "restarted" : receipt.state };
			}
			if (conv.phase === "idle") {
				reopenRun(id, "resume");
				runSubagentTurn(owner, id, conv, opened.session, message);
				return { state: "restarted" };
			}
			if (conv.phase !== "running") return { state: "missed" };
			let disposition: TurnPromptDisposition | undefined;
			try {
				await owner.turns.steer(conv, opened.session, message, {
					onDisposition: (next) => {
						disposition = next;
					},
				});
			} catch (error) {
				if (isSessionRetiredError(error)) return { state: "missed" };
				throw error;
			}
			return { state: conv.compaction || disposition === "queued" ? "queued" : "delivered" };
		},
		templates: () => [...templateRows()],
		selfId: () => runtime.activeConversationId(),

		complete: async (convId, summary, evidence) => {
			const owner = ownerOf(convId);
			const opened = owner.options.sessions?.get(convId);
			const facts = collectTranscriptFacts(opened?.session.messages ?? []);
			const verdict = evidence ? verifyEvidence(evidence, facts, { now: options.now() }) : undefined;
			if (verdict && verdict.issues.length > 0) {
				return { ok: false, issues: verdict.issues, evidence: verdict };
			}
			const conv = owner.registry.get(convId);

			settlement.settle(owner, convId, {
				state: "done",
				output: summary,
				evidence: verdict,
				parentId: conv?.meta.parentId,
				type: conv?.meta.kind,
				title: conv?.meta.title,
				cwd: conv?.meta.cwd,
			});
			return { ok: true, ...(verdict ? { evidence: verdict } : {}) };
		},
		ledger: {
			list: (opts) => managed.listLedgerRuns(opts),
			read: async (runId) => {
				const ledger = ledgerFor(runtime);
				if (!ledger) return undefined;
				await ledger.ready();
				return ledger.read(runId);
			},
			events: async (runId, limit) => (await ledgerFor(runtime)?.events(runId, limit ?? 8)) ?? [],
		},

		consult: {
			consultParent: async (selfId, questions, signal) => {
				const bundle = options.communication;
				if (!bundle) throw new Error("Parent consultation is unavailable: collaboration channel is not wired.");
				const self = runtime.registry.get(selfId);
				const parentId = self?.meta.parentId;
				if (!self || !parentId) throw new Error("Parent consultation requires a parent conversation.");
				return communicateFrom(
					bundle,
					self,
					"request",
					{ to: parentId, message: questions.map((q) => q.question).join("\n"), questions },
					signal,
				);
			},
			answerConsult: (selfId, _runId, requestId, answers, message) => {
				const bundle = options.communication;
				if (!bundle) throw new Error("Answering a consult is unavailable: collaboration channel is not wired.");
				const self = runtime.registry.get(selfId);
				if (!self) throw new Error("Consult target is no longer available.");
				return communicateFrom(bundle, self, "reply", {
					requestId,
					...(answers ? { answers } : {}),
					...(message ? { message } : {}),
				});
			},
			escalateConsult: (selfId, _runId, requestId) => {
				const bundle = options.communication;
				if (!bundle) throw new Error("Escalating a consult is unavailable: collaboration channel is not wired.");
				const self = runtime.registry.get(selfId);
				if (!self) throw new Error("Consult target is no longer available.");
				return communicateFrom(bundle, self, "escalate", { requestId });
			},
			pending: (parentId) => {
				const bundle = options.communication;
				const parent = runtime.registry.get(parentId);
				if (!bundle || !parent) return [];
				return conversationCommunication
					.incomingRequests(bundle.endpointOf(parent))
					.map((r) => ({ runId: r.runId, requestId: r.requestId, questions: r.questions }));
			},
		},
		resume: async (selfId, runId, message) => {

			const ledger = ledgerFor(runtime);
			if (!ledger?.read(runId)) {
				const selfConv = runtime.registry.get(selfId);
				const sid = sessionIdFromSessionFile(selfConv?.meta?.sessionFile);
				const selfIds = sid && sid !== selfId ? [selfId, sid] : [selfId];
				const text =
					typeof message === "string" && message.trim()
						? message.trim()
						: "（续跑）接上你上一轮的上下文，继续完成剩下的工作；如果已全部完成，简要复述最终结论即可。";
				const externalResult = await external.resume(runId, selfIds, text);
				if (externalResult) return externalResult;
			}
			return managed.resumeRun(selfId, runId, message);
		},

		dismiss: async (convId, opts) => {
			const owner = ownerOf(convId);
			const conv = owner.registry.get(convId);
			const record = registry.get(convId);
			if (!conv && !record) return { ok: false, reason: "not-found" };
			if (record?.state === "running" && !opts?.force) return { ok: false, reason: "running" };
			const finishedAt = options.now();
			ledgerFor(owner)?.upsert({
				runId: convId,
				parentRunId: conv?.meta.parentId ?? record?.parentId ?? "",
				cwd: conv?.meta.cwd ?? "",
				type: conv?.meta.kind ?? "subagent",
				title: conv?.meta.title ?? convId,
				prompt: "",
				state: "dismissed",
				createdAt: finishedAt,
				finishedAt,
				updatedAt: finishedAt,
				bootId: "",

				persisted: conv ? !conv.ephemeral : false,
				...(conv?.meta.sessionFile ? { sessionFile: conv.meta.sessionFile } : {}),
			});
			owner.options.sessions?.close(convId);
			if (record?.state === "running") registry.settle(convId, { state: "stopped" });
			conv?.retire();
			conv?.finishRetire();
			owner.registry.remove(convId);

			if (!owner.isDisposed()) owner.optionalFrames()?.resendSessionRows?.();
			return { ok: true };
		},
		handoff: async (fromRunId, toRunId, payload) => {
			const bundle = options.communication;
			if (!bundle) throw new Error("Handoff is unavailable: collaboration channel is not wired.");
			const from = runtime.registry.get(fromRunId);
			if (!from) throw new Error(`Handoff source ${fromRunId} is no longer available.`);
			await communicateFrom(bundle, from, "send", { to: toRunId, message: payload });
		},
	});

	return {
		registry,
		toolFor: (conversationId) => createSubagentTool(host, conversationId),

		rehydrate: (onlyParentId) => managed.rehydrate(onlyParentId),

		revive: (id) => managed.revive(id),

		externalParentIds: () => external.parentIds(),

		reopen: (conversationId, reason) => reopenRun(conversationId, reason ?? "resume"),
		settle: (conversationId, outcome, error) => {
			if (!registry.get(conversationId)) return;
			const owner = ownerOf(conversationId);
			const conv = owner.registry.get(conversationId);
			const opened = owner.options?.sessions?.get(conversationId);

			settlement.settle(owner, conversationId, {
				state: outcome,
				...(error === undefined ? {} : { error }),
				output: opened?.session.getLastAssistantText?.() ?? "",
				...(conv ? { cwd: conv.meta.cwd } : {}),
			});
		},
	};
}
