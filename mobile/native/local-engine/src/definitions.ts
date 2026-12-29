import type { PluginListenerHandle } from "@capacitor/core";

export type LocalEnginePhase =
	"notInstalled" | "installing" | "installed" | "starting" | "running" | "stopping" | "error";

export interface LocalEngineStatus {
	phase: LocalEnginePhase;
	abi: string;

	builtinVersion: string;

	installedVersion: string | null;

	baseUrl: string | null;

	token: string | null;
	error: string | null;
}

export interface LocalEngineLogEntry {
	seq: number;
	line: string;
	stream: "stdout" | "stderr" | "system";
}

export interface LocalEngineEndpoint {
	serverUrl: string;
	token: string;
}

export interface LocalEnginePlugin {
	getStatus(): Promise<LocalEngineStatus>;

	install(): Promise<void>;

	start(): Promise<{ endpoint: LocalEngineEndpoint }>;
	stop(): Promise<void>;
	getLogSnapshot(options?: { lines?: number }): Promise<{ entries: LocalEngineLogEntry[]; throughSeq: number }>;

	reset(): Promise<void>;
	addListener(
		eventName: "status",
		listener: (event: { status: LocalEngineStatus }) => void,
	): Promise<PluginListenerHandle>;
	addListener(
		eventName: "logs",
		listener: (event: { entries: LocalEngineLogEntry[] }) => void,
	): Promise<PluginListenerHandle>;
	addListener(
		eventName: "progress",
		listener: (event: { step: "extract" | "verify"; done: number; total: number }) => void,
	): Promise<PluginListenerHandle>;
	removeAllListeners(): Promise<void>;
}
