import { normalizePathKey } from "../projects-schema.js";
import {
	conversationCommunication,
	formatCommunicationMessage,
	type CommunicationAction,
	type CommunicationArgs,
	type CommunicationEnvelope,
	type CommunicationEndpoint,
	type CommunicationHost,
	type CommunicationRecipient,
	type DeliveryStatus,
} from "../conversation-communication.js";
import type { PendingQuestion, QuestionResult } from "../pending-question.js";
import type { UiQuestion } from "../../../../shared/protocol.js";
import type { Conversation } from "../kernel/conversation/index.js";
import { makeCommunicateTool } from "../adapters/tools/communicate.js";
import type { ClientRuntime } from "./client-runtime.js";

export interface CommunicationHostDeps {

	runtime(): ClientRuntime;

	askUser(conversationId: string, questions: UiQuestion[], signal: AbortSignal): Promise<QuestionResult>;

	reviveTarget?(id: string): Promise<Conversation | undefined>;
}

export interface CommunicationHostBundle {
	host: CommunicationHost;
	endpointOf(conv: Conversation): CommunicationEndpoint;
}

export function createCommunicationHost(deps: CommunicationHostDeps): CommunicationHostBundle {
	const endpoints = new Map<string, CommunicationEndpoint>();
	const endpointOf = (conv: Conversation): CommunicationEndpoint => {
		const cached = endpoints.get(conv.id);
		if (cached) return cached;
		const endpoint: CommunicationEndpoint = {
			id: conv.id,
			cwd: conv.meta.cwd,
			...(conv.meta.parentId ? { parentId: conv.meta.parentId } : {}),
		};
		endpoints.set(conv.id, endpoint);
		return endpoint;
	};
	const convOf = (endpoint: CommunicationEndpoint): Conversation | undefined =>
		deps.runtime().registry.get(endpoint.id);

	const projectOf = (endpoint: CommunicationEndpoint): string => {
		let conv = convOf(endpoint);
		const seen = new Set<string>();
		while (conv && conv.meta.parentId && !seen.has(conv.id)) {
			seen.add(conv.id);
			const parent = deps.runtime().registry.get(conv.meta.parentId);
			if (!parent) break;
			conv = parent;
		}
		return normalizePathKey(conv?.meta.cwd ?? endpoint.cwd);
	};

	const resolveTarget = (
		senderId: string,
		to: string,
	): CommunicationEndpoint | undefined | Promise<CommunicationEndpoint | undefined> => {
		const target = to.trim();
		if (!target) return undefined;
		const runtime = deps.runtime();
		const sender = runtime.registry.get(senderId);
		const lower = target.toLowerCase();

		if (!deps.reviveTarget) {
			if (lower === "self" && sender) return endpointOf(sender);
			if (lower === "parent") {
				const parentId = sender?.meta.parentId;
				const parent = parentId ? runtime.registry.get(parentId) : undefined;
				return parent ? endpointOf(parent) : undefined;
			}
			if (lower === "root") {
				let conv = sender;
				const seen = new Set<string>();
				while (conv?.meta.parentId && !seen.has(conv.id)) {
					seen.add(conv.id);
					conv = runtime.registry.get(conv.meta.parentId) ?? conv;
					if (!conv.meta.parentId) break;
				}
				return conv ? endpointOf(conv) : undefined;
			}
			const direct = runtime.registry.get(target);
			return direct ? endpointOf(direct) : undefined;
		}

		const revive = async (id: string | undefined): Promise<Conversation | undefined> => {
			if (!id) return undefined;
			const hit = runtime.registry.get(id);
			if (hit) return hit;
			try {
				return await deps.reviveTarget?.(id);
			} catch {
				return undefined;
			}
		};
		const rootAsync = async (from: Conversation | undefined): Promise<CommunicationEndpoint | undefined> => {
			let conv = from;
			const seen = new Set<string>();
			while (conv?.meta.parentId && !seen.has(conv.id)) {
				seen.add(conv.id);
				const up = await revive(conv.meta.parentId);
				if (!up) break;
				conv = up;
			}
			return conv ? endpointOf(conv) : undefined;
		};
		if (lower === "self" && sender) return endpointOf(sender);
		if (lower === "parent") {
			const parentId = sender?.meta.parentId;
			if (!parentId) return undefined;
			const parent = runtime.registry.get(parentId);
			if (parent) return endpointOf(parent);
			return revive(parentId).then((p) => (p ? endpointOf(p) : undefined));
		}
		if (lower === "root") {
			let conv = sender;
			const seen = new Set<string>();
			let missing = false;
			while (conv?.meta.parentId && !seen.has(conv.id)) {
				seen.add(conv.id);
				const up = runtime.registry.get(conv.meta.parentId);
				if (!up) {
					missing = true;
					break;
				}
				conv = up;
			}
			if (missing) return rootAsync(conv);
			return conv ? endpointOf(conv) : undefined;
		}
		const direct = runtime.registry.get(target);
		if (direct) return endpointOf(direct);
		return revive(target).then((d) => (d ? endpointOf(d) : undefined));
	};

	const authorize = (sender: CommunicationEndpoint, target: CommunicationEndpoint): void => {
		const from = convOf(sender);
		const to = convOf(target);
		if (!from || !to) throw new Error("Communication endpoint is no longer available");

		if ((from.meta.botId ?? "") !== (to.meta.botId ?? ""))
			throw new Error("Communication cannot cross Bot execution boundaries");
	};

	const deliver = async (
		target: CommunicationEndpoint,
		envelope: CommunicationEnvelope,
		signal?: AbortSignal,
		sender?: CommunicationEndpoint,
	): Promise<DeliveryStatus> => {
		if (signal?.aborted) throw new Error("Communication aborted");
		const conv = convOf(target);
		if (!conv) throw new Error("Communication target conversation is gone");
		if (!conv.acceptsTurns) throw new Error("Communication target conversation is gone");
		const source = sender ? convOf(sender) : undefined;

		if (conv.compaction) return "queued";
		const text = formatCommunicationMessage(envelope, {
			...(source?.meta.title ? { title: source.meta.title } : {}),
			...(source?.meta.kind === "subagent" ? { subagentType: source.meta.kind } : {}),
		});
		await deps.runtime().noteConversation(conv.id, text);
		return "delivered";
	};

	const host: CommunicationHost = {
		projectKey: projectOf,
		address: (endpoint) => endpoint.id,
		resolveTarget,
		authorize,
		listRecipients: (sender) => {
			const out: CommunicationRecipient[] = [];
			const senderProject = projectOf(sender);
			for (const conv of deps.runtime().registry.list()) {
				if (!conv.acceptsTurns) continue;
				try {
					authorize(sender, endpointOf(conv));
					if (projectOf(endpointOf(conv)) !== senderProject) continue;
				} catch {
					continue;
				}
				out.push({ address: conv.id, id: conv.id, title: conv.meta.title });
				if (out.length >= 256) break;
			}
			return out;
		},
		deliver,

		askUser: (sender, question: PendingQuestion, signal) => {
			void (async () => {
				try {
					question.resolve(await deps.askUser(sender.id, question.questions, signal ?? new AbortController().signal));
				} catch {
					question.resolve({ cancelled: true, reason: "User question delivery failed" });
				}
			})();
		},
	};
	return { host, endpointOf };
}

export function makeCommunicateToolFor(bundle: CommunicationHostBundle, conv: Conversation): unknown {
	return makeCommunicateTool({
		communicate: (action, args, signal) => communicateFrom(bundle, conv, action, args, signal),
	});
}

export function communicateFrom(
	bundle: CommunicationHostBundle,
	conv: Conversation,
	action: CommunicationAction,
	args: CommunicationArgs,
	signal?: AbortSignal,
) {
	return conversationCommunication.communicate(bundle.host, bundle.endpointOf(conv), action, args, signal);
}
