import { systemClock, systemIds, type Clock, type IdFactory } from "./clock.js";
import type { PluginContext } from "../kernel/types.js";
import type { PluginHost } from "../kernel/host.js";
import type { CoreContentBlock, CoreMessage, ModelRef, ThinkingLevel } from "../transport/types.js";
import type { ToolPolicy } from "./tool-registry.js";
import type { TranscriptMessageEntry, TranscriptStore } from "./transcript.js";
import { SessionMeter } from "./meter.js";
import { deliveryMode, type DeliveryKind, type SessionPhase } from "./delivery-gate.js";
import { normalizeMaxRetries } from "./model-retry.js";
import { runTurnLoop, type TurnEvent, type TurnLoopResult } from "./turn-loop.js";

export type { SessionPhase };

export type SubmitMode = DeliveryKind;

export class SessionRetiredError extends Error {
	readonly code = "session_retired";
	readonly sessionId: string;

	constructor(sessionId: string) {
		super(`Session "${sessionId}" is retiring or retired and no longer accepts turns`);
		this.name = "SessionRetiredError";
		this.sessionId = sessionId;
	}
}

export interface SessionContextSettings {
	readonly softCapTokens?: number;
	readonly autoCompactionInstructions?: string;
}

export interface SessionRetrySettings {

	readonly maxRetries?: number;

	readonly delayMs?: (retryIndex: number) => number;
}

export interface SessionOptions {

	readonly clock?: Clock;
	readonly ids?: IdFactory;
	readonly id?: string;
	readonly cwd?: string;
	readonly host: PluginHost;

	readonly parentCtx?: PluginContext;
	readonly model: ModelRef;
	readonly thinkingLevel?: ThinkingLevel;
	readonly policy?: ToolPolicy;
	readonly transcript?: TranscriptStore;
	readonly initialMessages?: readonly CoreMessage[];
	readonly maxSteps?: number;

	readonly autoCompactOnOverflow?: boolean;

	readonly getContextSettings?: () => SessionContextSettings;

	readonly getRetrySettings?: () => SessionRetrySettings | undefined;
}

interface PendingIntent {
	readonly message: CoreMessage;
	readonly resolve: (result: TurnLoopResult) => void;
	readonly reject: (error: unknown) => void;
}

export class AgentSession {
	readonly id: string;
	readonly cwd?: string;
	readonly transcript?: TranscriptStore;
	readonly ctx: PluginContext;
	readonly meter = new SessionMeter();
	private readonly host: PluginHost;
	private readonly clock: Clock;
	private readonly messages: CoreMessage[];
	private readonly listeners = new Set<(event: TurnEvent) => void>();
	private readonly steerQueue: CoreMessage[] = [];
	private readonly followUpQueue: PendingIntent[] = [];
	private readonly maxSteps?: number;
	private readonly autoCompactOnOverflow: boolean;
	private readonly getContextSettings?: () => SessionContextSettings;
	private readonly getRetrySettings?: () => SessionRetrySettings | undefined;

	private model: ModelRef;
	private thinkingLevel?: ThinkingLevel;
	private policy: ToolPolicy;
	private phase: SessionPhase = "idle";
	private activeAbort: AbortController | null = null;

	get transcriptStore(): TranscriptStore | undefined {
		return this.transcript;
	}

	private activeRun: Promise<void> | null = null;

	constructor(options: SessionOptions) {
		this.clock = options.clock ?? systemClock;
		this.id = options.id ?? options.transcript?.sessionId ?? (options.ids ?? systemIds).next();
		this.cwd = options.cwd;
		this.transcript = options.transcript;
		this.host = options.host;
		this.model = options.model;
		this.thinkingLevel = options.thinkingLevel;
		this.policy = options.policy ?? {};
		this.messages = [...(options.initialMessages ?? options.transcript?.getActiveMessages() ?? [])];
		this.maxSteps = options.maxSteps;
		this.autoCompactOnOverflow = options.autoCompactOnOverflow ?? true;
		this.getContextSettings = options.getContextSettings;
		this.getRetrySettings = options.getRetrySettings;
		this.ctx = (options.parentCtx ?? this.host).fork(`session:${this.id}`, "agent-session");
		const unsubMeter = this.meter.subscribe((snap) => {
			this.ctx.emit("session:usage_updated", {
				sessionId: this.id,
				contextTokens: snap.contextTokens,
				...(snap.contextWindow !== undefined ? { contextWindow: snap.contextWindow } : {}),
			});
		});
		this.ctx.effect(unsubMeter);
		this.ctx.effect(() => {
			this.transcript?.release?.();
		});
		this.ctx.effect(() => {
			this.meter.clearListeners();
			this.listeners.clear();
		});
		const modelInfo = this.host.tryGet("transport")?.getModelInfo(this.model);
		this.meter.restoreFromMessages(this.messages, modelInfo?.contextWindow);
		if (this.messages.length > 0) {
			this.ctx.emit("session:restored", { sessionId: this.id, messageCount: this.messages.length });
		}
	}

	get currentPhase(): SessionPhase {
		return this.phase;
	}

	getMessages(): readonly CoreMessage[] {
		return this.messages;
	}

	setModel(model: ModelRef): void {
		this.model = model;
	}

	setThinkingLevel(level: ThinkingLevel | undefined): void {
		this.thinkingLevel = level;
	}

	setPolicy(policy: ToolPolicy): void {
		this.policy = policy;
	}

	promoteTools(names: readonly string[]): void {
		const merged = new Set([...(this.policy.promoted ?? []), ...names]);
		this.policy = { ...this.policy, promoted: [...merged] };
	}

	subscribe(listener: (event: TurnEvent) => void): () => void {
		this.listeners.add(listener);
		return () => {
			this.listeners.delete(listener);
		};
	}

	submit(input: string | readonly CoreContentBlock[], mode: SubmitMode = "prompt"): Promise<TurnLoopResult> {
		const verdict = deliveryMode(this.phase, mode);
		if (verdict === "reject") return Promise.reject(new SessionRetiredError(this.id));

		const userMsg: CoreMessage = { role: "user", content: input, timestamp: this.clock.now() };

		if (verdict === "steer") {
			this.steerQueue.push(userMsg);
			return Promise.resolve({
				addedMessages: [userMsg],
				steps: 0,
				aborted: false,
				overflow: false,
				maxStepsReached: false,
			});
		}

		if (verdict === "queue") {
			return new Promise<TurnLoopResult>((resolve, reject) => {
				this.followUpQueue.push({ message: userMsg, resolve, reject });
			});
		}

		return this.startTurn(userMsg);
	}

	async compact(compactor: (messages: readonly CoreMessage[]) => Promise<readonly CoreMessage[]>): Promise<void> {
		if (this.phase === "retiring" || this.phase === "retired") {
			throw new SessionRetiredError(this.id);
		}
		if (this.phase !== "idle") {
			throw new Error(`Cannot compact session "${this.id}" while phase is "${this.phase}"`);
		}
		this.phase = "compacting";
		try {
			const next = await compactor([...this.messages]);
			this.messages.length = 0;
			this.messages.push(...next);
		} finally {
			if (this.phase === "compacting") {
				this.phase = "idle";
				this.drainFollowUp();
			}
		}
	}

	async compactNow(): Promise<string> {
		const compactor = this.host.get("compactor");
		let summary = "";
		await this.compact(async (msgs) => {
			const abort = new AbortController();
			this.activeAbort = abort;
			try {
				const out = await compactor.compact({
					messages: msgs,
					model: this.model,
					transport: this.host.get("transport"),
					signal: abort.signal,
					sessionId: this.id,
					customInstructions: this.getContextSettings?.().autoCompactionInstructions,
				});
				summary = out.summary;
				await this.recordCompaction(out.summary, out.keptCount);
				return [
					{ role: "user", content: `[Conversation Summary]\n${out.summary}`, timestamp: this.clock.now() },
					...out.keptMessages,
				];
			} finally {
				if (this.activeAbort === abort) this.activeAbort = null;
			}
		});
		return summary;
	}

	abort(): void {
		this.activeAbort?.abort();
	}

	async dispose(): Promise<void> {
		if (this.phase === "retired") return;
		this.phase = "retiring";
		this.activeAbort?.abort();
		this.steerQueue.length = 0;

		while (this.followUpQueue.length > 0) {
			const pending = this.followUpQueue.shift()!;
			pending.reject(new SessionRetiredError(this.id));
		}

		try {
			await this.activeRun;
		} catch {

		}

		await this.ctx.dispose();
		this.phase = "retired";
	}

	private async recordCompaction(summary: string, keptCount: number): Promise<void> {
		if (!this.transcript) return;
		const msgEntries = this.transcript.getBranchPath().filter((e): e is TranscriptMessageEntry => e.type === "message");
		const keepFromId =
			keptCount > 0 && msgEntries.length >= keptCount ? msgEntries[msgEntries.length - keptCount]!.id : null;
		await this.transcript.appendCompaction(summary, keepFromId);
	}

	private startTurn(userMsg: CoreMessage): Promise<TurnLoopResult> {
		this.phase = "running";
		const abort = new AbortController();
		this.activeAbort = abort;

		const execute = async (): Promise<TurnLoopResult> => {
			this.messages.push(userMsg);
			await this.transcript?.appendMessage(userMsg);

			const promptText =
				typeof userMsg.content === "string"
					? userMsg.content
					: userMsg.content
							.filter((b): b is Extract<typeof b, { type: "text" }> => b.type === "text")
							.map((b) => b.text)
							.join("\n");
			const blocked = await this.ctx.bail("turn:before_prompt", { sessionId: this.id, text: promptText });
			if (blocked) {
				const blockedMsg: CoreMessage = {
					role: "assistant",
					content: [],
					stopReason: "error",
					errorMessage: blocked.reason,
					timestamp: this.clock.now(),
				};
				this.messages.push(blockedMsg);
				await this.transcript?.appendMessage(blockedMsg);
				return {
					addedMessages: [userMsg, blockedMsg],
					finalMessage: blockedMsg,
					steps: 0,
					aborted: false,
					overflow: false,
					maxStepsReached: false,
				};
			}

			const compactor = this.autoCompactOnOverflow ? this.host.tryGet("compactor") : undefined;
			const ctxSettings = this.getContextSettings?.();
			const modelInfo = this.host.get("transport").getModelInfo(this.model);
			if (
				compactor &&
				ctxSettings?.softCapTokens &&
				ctxSettings.softCapTokens > 0 &&
				compactor.shouldCompact(this.messages, modelInfo, ctxSettings.softCapTokens)
			) {
				this.phase = "compacting";
				const out = await compactor.compact({
					messages: [...this.messages],
					model: this.model,
					transport: this.host.get("transport"),
					signal: abort.signal,
					sessionId: this.id,
					customInstructions: ctxSettings.autoCompactionInstructions,
				});
				await this.recordCompaction(out.summary, out.keptCount);
				this.messages.length = 0;
				this.messages.push(
					{ role: "user", content: `[Conversation Summary]\n${out.summary}`, timestamp: this.clock.now() },
					...out.keptMessages,
				);
				this.meter.recordCompaction(this.messages, modelInfo?.contextWindow);
				this.ctx.emit("session:compacted", { sessionId: this.id, keptCount: out.keptCount });
				if (this.phase === "compacting") {
					this.phase = "running";
				}
			}

			this.meter.beginTurn();

			const retry = this.getRetrySettings?.();
			const runOnce = () =>
				runTurnLoop({
					sessionId: this.id,
					cwd: this.cwd,
					ctx: this.ctx,
					transport: this.host.get("transport"),
					tools: this.host.get("tools"),
					promptComposer: this.host.get("promptComposer"),
					getModel: () => this.model,
					getThinkingLevel: () => this.thinkingLevel,
					getPolicy: () => this.policy,
					messages: this.messages,
					drainSteer: () => this.steerQueue.splice(0, this.steerQueue.length),
					onEvent: (ev) => {
						if (ev.type === "assistant_message" && ev.message.usage) {
							const info = this.host.get("transport").getModelInfo(this.model);
							this.meter.recordStep(ev.message.usage, info?.contextWindow);
						}
						for (const fn of [...this.listeners]) fn(ev);
					},
					onMessageCommitted: async (msg) => {
						await this.transcript?.appendMessage(msg);
					},
					signal: abort.signal,
					maxSteps: this.maxSteps,
					maxRetries: normalizeMaxRetries(retry?.maxRetries),
					...(retry?.delayMs ? { retryDelayMs: retry.delayMs } : {}),
				});

			let result = await runOnce();

			if (result.overflow && !abort.signal.aborted && compactor) {

				if (result.finalMessage && this.messages[this.messages.length - 1] === result.finalMessage) {
					this.messages.pop();
				}
				this.phase = "compacting";
				const out = await compactor.compact({
					messages: [...this.messages],
					model: this.model,
					transport: this.host.get("transport"),
					signal: abort.signal,
					sessionId: this.id,
					customInstructions: ctxSettings?.autoCompactionInstructions,
				});
				await this.recordCompaction(out.summary, out.keptCount);
				this.messages.length = 0;
				this.messages.push(
					{ role: "user", content: `[Conversation Summary]\n${out.summary}`, timestamp: this.clock.now() },
					...out.keptMessages,
				);
				this.meter.recordCompaction(this.messages, modelInfo?.contextWindow);
				this.ctx.emit("session:compacted", { sessionId: this.id, keptCount: out.keptCount });
				if (this.phase === "compacting") {
					this.phase = "running";
				}
				result = await runOnce();
			}

			return result;
		};

		const runPromise = execute();
		this.activeRun = runPromise.then(
			() => undefined,
			() => undefined,
		);

		return runPromise.finally(() => {
			if (this.activeAbort === abort) {
				this.activeAbort = null;
			}
			this.activeRun = null;
			if (this.phase === "running" || this.phase === "compacting") {
				this.phase = "idle";
				this.drainFollowUp();
			}
		});
	}

	private drainFollowUp(): void {
		if (this.phase !== "idle") return;
		const next = this.followUpQueue.shift();
		if (!next) return;
		this.startTurn(next.message).then(next.resolve, next.reject);
	}
}
