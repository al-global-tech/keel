import { randomUUID } from "node:crypto";
import type { SessionManager } from "@earendil-works/pi-coding-agent";
import type { RemoteSshService } from "./remote-ssh-service.js";
import { cleanupRemoteNativeCliFiles } from "./native-cli-remote-files.js";
import { remoteNativeCliCleanupQueue } from "./native-cli-remote-cleanup.js";
import { prepareNativeCliSessionLaunch } from "./native-cli-session.js";
import type { NativeCliSessionEvent, PreparedNativeCliSession } from "./native-cli-runtime.js";
import {
	acceptNativeCliEvent,
	createNativeCliBinding,
	isNativeCliStagingPath,
	readNativeCliBinding,
	type NativeCliBinding,
} from "./native-cli-state.js";
import type { NativeCliConfig, NativeCliStatus } from "../shared/protocol.js";

export type NativeCliBindingSource = Pick<SessionManager, "getEntries">;

export function resolveNativeCliBinding(input: {
	config: NativeCliConfig;
	cwd: string;
	session: NativeCliBindingSource | undefined;
}): NativeCliBinding {
	if (!input.session) throw new Error("CLI conversation session is not available");
	return (
		readNativeCliBinding(input.session, input.config, input.cwd) ?? createNativeCliBinding(input.config, input.cwd)
	);
}

export async function prepareNativeCliRuntimeSession(input: {
	config: NativeCliConfig;
	binding: NativeCliBinding;
	cwd: string;
	dataDir: string;
	signal?: AbortSignal;
	observeOnly?: boolean;
	onEvent(event: NativeCliSessionEvent): void;

	service?: RemoteSshService;

	persist(binding: NativeCliBinding): void;
}): Promise<PreparedNativeCliSession> {
	const { binding } = input;
	input.persist(binding);
	const prepared = await prepareNativeCliSessionLaunch(
		input.config,
		{ key: binding.key, nativeId: binding.nativeId },
		{
			cwd: input.cwd,
			dataDir: input.dataDir,
			...(input.service ? { service: input.service } : {}),
			...(input.signal ? { signal: input.signal } : {}),
			...(binding.lastEventId ? { lastEventId: binding.lastEventId } : {}),
			...(input.observeOnly ? { observeOnly: true } : {}),
			onEvent: input.onEvent,
		},
	);
	if (prepared.ref.nativeId) binding.nativeId = prepared.ref.nativeId;
	input.persist(binding);
	return prepared;
}

export function retainNativeCliStagingPaths(binding: NativeCliBinding, paths: readonly string[]): void {
	if (paths.some((path) => !isNativeCliStagingPath(path))) throw new Error("Invalid remote CLI staging directory");
	const all = [...new Set([...(binding.stagingPaths ?? []), ...paths])];
	if (all.length > 2048) throw new Error("Too many remote CLI staging directories");
	binding.stagingPaths = all;
}

export function assignNativeCliProcessId(binding: NativeCliBinding, created: boolean): boolean {
	if (!created && binding.processId) return false;
	binding.processId = randomUUID();
	return true;
}

export async function cleanupNativeCliStagingFiles(input: {
	binding: NativeCliBinding;
	cwd: string;
	service: RemoteSshService | null;
}): Promise<string[]> {
	const paths = [...(input.binding.stagingPaths ?? [])];
	if (!input.service || !paths.length) return [];
	const removed: string[] = [];
	for (let index = 0; index < paths.length; index += 32) {
		const batch = paths.slice(index, index + 32);
		try {
			await cleanupRemoteNativeCliFiles(input.service, input.cwd, batch);
			removed.push(...batch);
		} catch {
			remoteNativeCliCleanupQueue.enqueue(input.service, input.cwd, batch);
		}
	}
	input.binding.stagingPaths = input.binding.stagingPaths?.filter((path) => !removed.includes(path));
	return removed;
}

export function mergeNativeCliStatus(
	current: NativeCliStatus | undefined,
	patch: Partial<NativeCliStatus>,
	now = Date.now(),
): NativeCliStatus {
	const status = { phase: "starting", updatedAt: now, ...current, ...patch } as NativeCliStatus;
	if (status.error) status.error = status.error.replace(/[\x00-\x1f\x7f-\x9f]/g, " ").slice(0, 512);
	return status;
}

export function observerErrorStatus(
	current: NativeCliStatus | undefined,
	input: { message: string; terminalAlive: boolean },
): Partial<NativeCliStatus> {
	return {
		nativeEvents: false,
		error: input.message,
		activity: void 0,
		phase: input.terminalAlive ? "running" : (current?.phase ?? "disconnected"),
	};
}

export interface NativeCliEventPlan {

	status?: Partial<NativeCliStatus>;

	persist: boolean;

	refreshTitle: boolean;

	submitted: boolean;

	kind?: "approval" | "done" | "error" | "question";
}

export function planNativeCliEvent(input: {
	event: NativeCliSessionEvent;
	binding: NativeCliBinding;
	current: NativeCliStatus | undefined;
	titleIsDefault: boolean;
	now?: number;
}): NativeCliEventPlan | undefined {
	const { event, binding } = input;
	const synthetic = event.type === "error" && event.code === "process_exit";
	if (
		event.type !== "working" &&
		!acceptNativeCliEvent(
			binding,
			event.eventId,
			!synthetic && (event.type !== "session" || Boolean(event.cursor)),
			event.type === "session" ? event.cursor : event.eventId,
		)
	)
		return undefined;
	const persist = event.type !== "working";
	if (event.type === "session") {
		binding.nativeId = event.nativeId;
		return { status: { sessionId: event.nativeId, resumable: true }, persist, refreshTitle: false, submitted: false };
	}
	const activity =
		event.type === "working" || event.type === "submitted"
			? "working"
			: event.type === "question"
				? "waiting_input"
				: event.type === "approval"
					? "waiting_approval"
					: "idle";
	const phase = input.current?.phase;
	const disconnected = phase === "disconnected" || phase === "exited";
	const now = input.now ?? Date.now();
	const refreshTitle =
		input.titleIsDefault &&
		(event.type === "submitted" || event.type === "working" || event.type === "done" || event.type === "error");
	const kind =
		event.type === "approval" || event.type === "question" || event.type === "error"
			? event.type
			: event.type === "done" && !event.aborted
				? "done"
				: undefined;
	return {
		status: {
			phase: disconnected ? phase : activity === "idle" ? "running" : activity,
			activity,
			lastActivityAt: now,
			updatedAt: now,
			...(synthetic ? {} : { nativeEvents: true }),
			error: event.type === "error" ? event.message : void 0,
		},
		persist,
		refreshTitle,
		submitted: event.type === "submitted",
		...(kind ? { kind } : {}),
	};
}

export interface NativeCliTerminalsHandle {
	detachNativeCli(id: string): void;
	stopNativeCli(id: string): Promise<void>;
	hasPersistentNativeCli(id: string): boolean;
}

export function detachNativeCliTerminal(terminals: NativeCliTerminalsHandle | undefined, terminalId: string): void {
	if (!terminals) throw new Error("CLI terminal manager is not available for this conversation");
	terminals.detachNativeCli(terminalId);
}

export async function stopNativeCliTerminal(
	terminals: NativeCliTerminalsHandle | undefined,
	input: { terminalId: string; keepAlive: boolean; confirmRemote?: () => Promise<void> },
): Promise<void> {
	if (!terminals) throw new Error("CLI terminal manager is not available for this conversation");
	if (input.keepAlive && !terminals.hasPersistentNativeCli(input.terminalId)) {
		if (!input.confirmRemote) throw new Error("SSH service is unavailable; remote stop could not be confirmed");
		await input.confirmRemote();
	}
	await terminals.stopNativeCli(input.terminalId);
}
