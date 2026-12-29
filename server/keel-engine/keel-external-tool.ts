export interface KeelExternalTool {
	readonly pluginId?: string;
	readonly name: string;
	readonly label?: string;
	readonly description: string;
	readonly promptGuidelines?: readonly string[];
	readonly parameters?: Record<string, unknown>;
	readonly namespace?: { readonly name: string };
	readonly exposure?: "direct" | "model-only" | "codemode" | "deferred" | "hidden";
	execute(toolCallId: string, params: Record<string, unknown>, signal?: AbortSignal): Promise<unknown> | unknown;
}
