import { KEEL_PORTS } from "../ports.js";

export const BACKEND_SERVICE_KEYS: readonly string[] = KEEL_PORTS.filter(
	(port) => port.id === "executionBackend",
).flatMap((port) => port.serviceKeys);

export interface MissingServiceDetail {

	readonly pluginId?: string;
	readonly scopeId?: string;

	readonly reason?: string;
}

export class MissingServiceError extends Error {
	readonly code: "missing_service" | "missing_backend" = "missing_service";
	readonly service: string;
	readonly pluginId?: string;
	readonly scopeId?: string;

	constructor(service: string, detail: MissingServiceDetail = {}) {
		const who = detail.pluginId ? `plugin "${detail.pluginId}"` : `scope "${detail.scopeId ?? "unknown"}"`;
		super(`Service "${service}" ${detail.reason ?? `is not available (required by ${who})`}`);
		this.name = "MissingServiceError";
		this.service = service;
		this.pluginId = detail.pluginId;
		this.scopeId = detail.scopeId;
	}
}

export class MissingBackendError extends MissingServiceError {
	override readonly code = "missing_backend" as const;
	readonly backend: string;

	constructor(backend: string, detail: MissingServiceDetail = {}) {
		super(backend, detail);
		this.name = "MissingBackendError";
		this.backend = backend;
	}
}

export function missingServiceError(service: string, detail: MissingServiceDetail = {}): MissingServiceError {
	return BACKEND_SERVICE_KEYS.includes(service)
		? new MissingBackendError(service, detail)
		: new MissingServiceError(service, detail);
}

export class SandboxExecRefusedError extends Error {
	readonly code = "sandbox_exec_refused";
	readonly cwd: string;

	constructor(cwd: string) {
		super(
			`Refused to execute in sandbox "${cwd}": no OS-isolated execution backend is configured (file tools stay inside the sandbox copy)`,
		);
		this.name = "SandboxExecRefusedError";
		this.cwd = cwd;
	}
}
