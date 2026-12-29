import { registerHooks } from "node:module";

export const SENTINEL = "// pi-web-ui #958: retired extension runner guard v1";

export type ExtensionRunnerPatchStatus = "patched" | "already" | "unsupported";

export const EMIT_CONTEXT_HEAD = `    async emitContext(messages) {\n        const ctx = this.createContext();\n        let currentMessages = structuredClone(messages);\n`;

export const EMIT_CONTEXT_GUARDED = `    async emitContext(messages) {\n        // #958: a retired session must not clone the transcript or walk extensions.\n        if (this.staleMessage) return messages;\n        const ctx = this.createContext();\n        let currentMessages = structuredClone(messages);\n`;

export const EMIT_TOOL_CALL_HEAD = `    async emitToolCall(event) {\n        const ctx = this.createContext();\n        let result;\n`;

export const EMIT_TOOL_CALL_GUARDED = `    async emitToolCall(event) {\n        // #958: a retired session must never run tools with its gates silently skipped; block instead of throwing.\n        if (this.staleMessage) return { block: true, reason: "This session was retired; tool calls are blocked." };\n        const ctx = this.createContext();\n        let result;\n`;

export const DISPOSE_HEAD = `        this._disconnectFromAgent();\n        this._eventListeners = [];\n`;

export const DISPOSE_GUARDED = `        // #958: the runner reference must not outlive dispose(), or every later turn reuses it.\n        if (this._extensionRunnerRef) this._extensionRunnerRef.current = undefined;\n        this._disconnectFromAgent();\n        this._eventListeners = [];\n`;

const UPSTREAM_CONTEXT_GUARD = "if (this.staleMessage) return messages;";
const UPSTREAM_REF_CLEAR = "_extensionRunnerRef.current = undefined";

function occurrences(source: string, needle: string): number {
	return source.split(needle).length - 1;
}

export function patchExtensionRunnerSource(source: string): { code: string; status: ExtensionRunnerPatchStatus } {
	if (source.includes(SENTINEL)) return { code: source, status: "already" };
	if (source.includes(UPSTREAM_CONTEXT_GUARD)) return { code: source, status: "already" };
	if (occurrences(source, EMIT_CONTEXT_HEAD) !== 1 || occurrences(source, EMIT_TOOL_CALL_HEAD) !== 1) {
		return { code: source, status: "unsupported" };
	}
	const code = source
		.replace(EMIT_CONTEXT_HEAD, EMIT_CONTEXT_GUARDED)
		.replace(EMIT_TOOL_CALL_HEAD, EMIT_TOOL_CALL_GUARDED);
	return { code: `${code}\n${SENTINEL}\n`, status: "patched" };
}

export function patchAgentSessionDisposeSource(source: string): {
	code: string;
	status: ExtensionRunnerPatchStatus;
} {
	if (source.includes(SENTINEL) || source.includes(UPSTREAM_REF_CLEAR)) return { code: source, status: "already" };
	if (occurrences(source, DISPOSE_HEAD) !== 1) return { code: source, status: "unsupported" };
	return { code: `${source.replace(DISPOSE_HEAD, DISPOSE_GUARDED)}\n${SENTINEL}\n`, status: "patched" };
}

export type ExtensionRunnerPatchTarget = "extension-runner" | "agent-session";

export function extensionRunnerPatchTarget(url: string): ExtensionRunnerPatchTarget | null {
	const path = url.replaceAll("\\", "/");
	if (!path.includes("/@earendil-works/pi-coding-agent/dist/core/")) return null;
	if (path.endsWith("/core/extensions/runner.js")) return "extension-runner";
	if (path.endsWith("/core/agent-session.js")) return "agent-session";
	return null;
}

export function applyExtensionRunnerPatch(
	source: string,
	target: ExtensionRunnerPatchTarget,
): { code: string; status: ExtensionRunnerPatchStatus } {
	return target === "extension-runner" ? patchExtensionRunnerSource(source) : patchAgentSessionDisposeSource(source);
}

export function registerExtensionRunnerPatch(): void {
	registerHooks({
		load(url, context, nextLoad) {
			const target = extensionRunnerPatchTarget(url);
			if (!target) return nextLoad(url, context);
			const loaded = nextLoad(url, context);
			if (loaded.source == null) return loaded;
			const source = typeof loaded.source === "string" ? loaded.source : new TextDecoder().decode(loaded.source);
			const result = applyExtensionRunnerPatch(source, target);
			if (result.status === "unsupported") {

				console.warn(`[extension-runner] #958 stale-session guard NOT applied (unrecognized SDK source): ${url}`);
				return loaded;
			}
			return result.status === "patched" ? { ...loaded, source: result.code } : loaded;
		},
	});
}
