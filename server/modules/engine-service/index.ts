import type { EngineId } from "../../../shared/protocol.js";
import type { BackgroundTaskService } from "../../background-task-service.js";
import type { EngineHolder } from "../../engine-owner-route.js";
import { findEngineHoldingClient, resolveOwnerRoute } from "../../engine-owner-route.js";
import type { EngineService } from "../../engine-service.js";
import type { OwnerRouting } from "../owner-routing/index.js";

export interface EngineServiceDeps {
	ensureEngine: (engine: EngineId) => EngineService;
	resolveClientEngine: (clientId: string) => EngineId;
	clientEngines: Map<string, EngineId>;
	activeEngines: () => EngineService[];
	backgroundTasks: BackgroundTaskService;
	noteSharedSocketOpen: () => void;
	noteSharedSocketClose: () => void;
	getSharedQuiesced: () => boolean;
	setSharedQuiesced: (value: boolean) => void;
	getCurrentDefaultEngine: () => EngineId;
	getPiServiceInstance: () => EngineService | null;
	engineHolders: () => EngineHolder[];
	refuseOwnerRoute: OwnerRouting["refuseOwnerRoute"];
	engineFollowerHooks: Map<string, (engine: EngineId) => void>;
}

export function createEngineService(deps: EngineServiceDeps): EngineService {
	const {
		ensureEngine,
		resolveClientEngine,
		clientEngines,
		activeEngines,
		backgroundTasks,
		noteSharedSocketOpen,
		noteSharedSocketClose,
		getSharedQuiesced,
		setSharedQuiesced,
		getCurrentDefaultEngine,
		getPiServiceInstance,
		engineHolders,
		refuseOwnerRoute,
		engineFollowerHooks,
	} = deps;

	const sharedViewOwners = new Map<string, { service: EngineService; ownerClientId: string; conversationId: string }>();

	const closeOtherSharedViews = (viewerId: string, keep: EngineService): void => {
		for (const s of activeEngines()) {
			if (s !== keep) s.closeSharedConversation?.(viewerId);
		}
	};

	return {
		attach(clientId, send, sendShared) {
			return ensureEngine(resolveClientEngine(clientId)).attach(clientId, send, sendShared);
		},
		detach(clientId, send) {
			const eng = clientEngines.get(clientId);
			if (eng) {
				ensureEngine(eng).detach(clientId, send);
			} else {
				for (const s of activeEngines()) s.detach(clientId, send);
			}

		},
		get(clientId) {
			if (!clientId) return undefined;
			const eng = clientEngines.get(clientId);
			if (eng) return ensureEngine(eng).get(clientId);
			for (const s of activeEngines()) {
				const cs = s.get(clientId);
				if (cs) return cs;
			}
			return undefined;
		},
		async disposeAll() {
			await Promise.all(activeEngines().map((s) => s.disposeAll()));
			backgroundTasks.disposeAll();
		},
		recordInterruptedRuns() {
			for (const s of activeEngines()) s.recordInterruptedRuns();
		},
		noteSocketOpen() {
			noteSharedSocketOpen();
			for (const s of activeEngines()) s.noteSocketOpen();
		},
		noteSocketClose() {
			noteSharedSocketClose();
			for (const s of activeEngines()) s.noteSocketClose();
		},
		isQuiesced() {
			return getSharedQuiesced() || activeEngines().some((s) => s.isQuiesced());
		},
		quiesce() {
			setSharedQuiesced(true);
			for (const s of activeEngines()) s.quiesce();
		},
		unquiesce() {
			setSharedQuiesced(false);
			for (const s of activeEngines()) s.unquiesce();
		},
		quiesceInfo() {
			for (const s of activeEngines()) {
				const info = s.quiesceInfo();
				if (info.quiesced) return info;
			}
			return { quiesced: false };
		},
		serviceStatus() {
			const primary = ensureEngine(getCurrentDefaultEngine());
			const base = primary.serviceStatus();
			let active = 0;
			let pending = 0;
			for (const s of activeEngines()) {
				active += s.activeConversations();
				pending += s.pendingMessages();
			}
			return {
				...base,
				activeConversations: active,
				pendingMessages: pending,
			};
		},
		activeConversations() {
			let n = 0;
			for (const s of activeEngines()) n += s.activeConversations();
			return n;
		},
		pendingMessages() {
			let n = 0;
			for (const s of activeEngines()) n += s.pendingMessages();
			return n;
		},
		applyPluginAgentTools() {
			for (const s of activeEngines()) s.applyPluginAgentTools();
		},
		applyPluginCommandCatalog() {
			for (const s of activeEngines()) s.applyPluginCommandCatalog();
		},
		applyPluginMarkers() {
			for (const s of activeEngines()) s.applyPluginMarkers?.();
		},
		refreshBackgroundServers() {
			for (const s of activeEngines()) s.refreshBackgroundServers();
		},
		setLocale(clientId, locale) {
			return ensureEngine(resolveClientEngine(clientId)).setLocale(clientId, locale);
		},
		openSharedConversation(viewerId, ownerId, convId, send, options) {

			const holder = findEngineHoldingClient(engineHolders(), ownerId, convId);
			const svc = holder?.service ?? ensureEngine(resolveClientEngine(viewerId));

			for (const s of activeEngines()) s.closeSharedConversation?.(viewerId);
			sharedViewOwners.set(viewerId, { service: svc, ownerClientId: ownerId, conversationId: convId });
			const opened = svc.openSharedConversation?.(viewerId, ownerId, convId, send, options) ?? false;
			if (!opened) sharedViewOwners.delete(viewerId);
			return opened;
		},
		closeSharedConversation(viewerId) {

			sharedViewOwners.delete(viewerId);
			for (const s of activeEngines()) s.closeSharedConversation?.(viewerId);
		},
		scheduledConversationFile(ownerId, convId) {

			return (
				ensureEngine("pi") as unknown as { scheduledConversationFile?: (o: string, c: string) => string | undefined }
			).scheduledConversationFile?.(ownerId, convId);
		},
		releaseScheduledConversation(sessionFile) {
			return (
				(
					ensureEngine("pi") as unknown as {
						releaseScheduledConversation?: (f: string) => {
							status: "idle" | "released" | "running";
							title?: string;
							ownerId?: string;
							conversationId?: string;
						};
					}
				).releaseScheduledConversation?.(sessionFile) ?? { status: "idle" }
			);
		},
		sharedConversationTarget(viewerId) {
			const rec = sharedViewOwners.get(viewerId);
			if (rec) {
				const target = rec.service.sharedConversationTarget?.(viewerId);
				if (target) return target;
				sharedViewOwners.delete(viewerId);
			}

			for (const s of activeEngines()) {
				const target = s.sharedConversationTarget?.(viewerId);
				if (target) return target;
			}
			return undefined;
		},
		dispatchSharedConversationMessage(viewerId, msg) {

			for (const s of activeEngines()) {
				if (s.dispatchSharedConversationMessage?.(viewerId, msg)) return true;
			}
			return false;
		},
		resolveSharedQuestion(viewerId, id, answers, cancelled, cancelReason) {
			for (const s of activeEngines()) {
				if (s.resolveSharedQuestion?.(viewerId, id, answers, cancelled, cancelReason)) return true;
			}
			return false;
		},
		resolveGlobalQuestion(id, answers, cancelled, cancelReason, owner) {
			for (const s of activeEngines()) {
				if (s.resolveGlobalQuestion?.(id, answers, cancelled, cancelReason, owner)) return true;
			}
			return false;
		},
		resolveSharedToolApproval(viewerId, ...args) {
			for (const s of activeEngines()) {
				if (s.resolveSharedToolApproval?.(viewerId, ...args)) return true;
			}
			return false;
		},
		resolveGlobalToolApproval(id, decision, editedParams, reason, scope, owner) {
			for (const s of activeEngines()) {
				if (s.resolveGlobalToolApproval?.(id, decision, editedParams, reason, scope, owner)) return true;
			}
			return false;
		},
		async takeOverConversation(targetId, ownerId, convId) {

			const route = resolveOwnerRoute(engineHolders(), ownerId, targetId, "takeOverConversation", convId);
			if (route.kind !== "ok") {
				refuseOwnerRoute(targetId, route, "过户", "takeover");
				return false;
			}
			const moved = await route.holder.service.takeOverConversation!(targetId, ownerId, convId);
			if (moved) closeOtherSharedViews(targetId, route.holder.service);

			if (moved && route.holder.engine !== resolveClientEngine(targetId)) {
				engineFollowerHooks.get(targetId)?.(route.holder.engine);
			}
			return moved;
		},

		async dismissConversation(clientId, msg) {
			const engine = ensureEngine(resolveClientEngine(clientId));
			if (resolveClientEngine(clientId) === "pi" && engine.dismissConversation) {
				return engine.dismissConversation(clientId, msg);
			}
			const cs = engine.get(clientId);
			if (!cs?.dismissConversation) return false;
			await cs.dismissConversation(msg.id, msg.withFinishedSubagents, msg.force);
			return true;
		},
		peekElsewhereQuestion(targetId, ownerId, convId) {
			const route = resolveOwnerRoute(engineHolders(), ownerId, targetId, "peekElsewhereQuestion", convId);
			if (route.kind === "ok") {
				return route.holder.service.peekElsewhereQuestion!(targetId, ownerId, convId);
			}
			refuseOwnerRoute(targetId, route, "预览别处的问卷", "previewing questions held elsewhere");
			return Promise.resolve();
		},
		navigateQuestion(targetId, id, ownerId) {

			const route = ownerId ? resolveOwnerRoute(engineHolders(), ownerId, targetId, "navigateQuestion") : undefined;
			if (route?.kind === "ok") {
				const svc = route.holder.service;
				return Promise.resolve(svc.navigateQuestion?.(targetId, id, ownerId)).then(() => {
					if (svc.sharedConversationTarget?.(targetId)) closeOtherSharedViews(targetId, svc);
				});
			}
			const targetSvc = ensureEngine(resolveClientEngine(targetId));
			return Promise.resolve(targetSvc.navigateQuestion?.(targetId, id, ownerId)).then(() => {
				if (targetSvc.sharedConversationTarget?.(targetId)) closeOtherSharedViews(targetId, targetSvc);
			});
		},
		answerElsewhereQuestion(targetId, ownerId, id, answers, cancelled, cancelReason) {
			const route = resolveOwnerRoute(engineHolders(), ownerId, targetId, "answerElsewhereQuestion");
			if (route.kind === "ok") {
				return route.holder.service.answerElsewhereQuestion!(targetId, ownerId, id, answers, cancelled, cancelReason);
			}
			refuseOwnerRoute(targetId, route, "跨页作答", "cross-page answering");
			return Promise.resolve();
		},
		readConversationForPlugins(options) {
			if (options?.clientId) {
				const eng = resolveClientEngine(options.clientId);
				return ensureEngine(eng).readConversationForPlugins?.(options) ?? null;
			}
			return getPiServiceInstance()?.readConversationForPlugins?.(options) ?? null;
		},
		chatFromPlugin(pluginId, req) {
			const piSvc = ensureEngine("pi");
			if (!piSvc.chatFromPlugin) {
				return Promise.reject(new Error("当前引擎不支持无头调用（仅标准 pi 引擎）"));
			}
			return piSvc.chatFromPlugin(pluginId, req);
		},
		newChatFromPlugin(pluginId, req) {
			const piSvc = ensureEngine("pi");
			if (!piSvc.newChatFromPlugin) {
				return Promise.reject(new Error("当前引擎不支持新建对话（仅标准 pi 引擎）"));
			}
			return piSvc.newChatFromPlugin(pluginId, req);
		},
	};
}
