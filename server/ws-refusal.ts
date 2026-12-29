import type { ClientMessage, ServerMessage } from "../shared/protocol.js";

export interface RefusalReason {
	readonly text: string;
	readonly textEn?: string;

	readonly error?: string;
}

export interface RefusalRequest {
	readonly type: string;
	readonly reqId?: unknown;
	readonly requestId?: unknown;
	readonly [field: string]: unknown;
}

export type RequestReply =
	| {
			readonly correlation: "reqId";
			readonly idKind: "number";
			readonly reply: (msg: RefusalRequest, reason: RefusalReason, reqId: number) => ServerMessage;
	  }
	| {
			readonly correlation: "reqId";
			readonly idKind: "string";
			readonly reply: (msg: RefusalRequest, reason: RefusalReason, reqId: string) => ServerMessage;
	  }
	| {
			readonly correlation: "requestId";
			readonly idKind: "string";
			readonly reply: (msg: RefusalRequest, reason: RefusalReason, requestId: string) => ServerMessage;
	  };

function failureText(reason: RefusalReason): string {
	return reason.error ?? reason.text;
}

function textField(msg: RefusalRequest, field: string): string {
	const value = msg[field];
	return typeof value === "string" ? value : "";
}

function firstString(value: unknown): string {
	if (!Array.isArray(value)) return "";
	const [first] = value;
	return typeof first === "string" ? first : "";
}

export const REQUEST_REPLIES: Partial<Record<ClientMessage["type"], RequestReply>> = {

	search_files: {
		correlation: "reqId",
		idKind: "number",

		reply: (_msg, _reason, reqId) => ({ type: "search_files_result", reqId, ok: false, results: [] }),
	},
	search_sessions: {
		correlation: "reqId",
		idKind: "number",
		reply: (msg, _reason, reqId) => ({
			type: "session_search_results",
			reqId,
			query: textField(msg, "query"),
			ok: false,
			results: [],
		}),
	},

	scm_status: {
		correlation: "reqId",
		idKind: "number",
		reply: (_msg, reason, reqId) => ({
			type: "scm_data",
			reqId,
			kind: "status",
			ok: false,
			error: failureText(reason),
		}),
	},
	scm_history: {
		correlation: "reqId",
		idKind: "number",
		reply: (_msg, reason, reqId) => ({
			type: "scm_data",
			reqId,
			kind: "history",
			ok: false,
			error: failureText(reason),
		}),
	},
	scm_filediff: {
		correlation: "reqId",
		idKind: "number",
		reply: (_msg, reason, reqId) => ({
			type: "scm_data",
			reqId,
			kind: "filediff",
			ok: false,
			error: failureText(reason),
		}),
	},
	scm_commit: {
		correlation: "reqId",
		idKind: "number",
		reply: (_msg, reason, reqId) => ({
			type: "scm_data",
			reqId,
			kind: "commit",
			ok: false,
			error: failureText(reason),
		}),
	},
	scm_commitmsg: {
		correlation: "reqId",
		idKind: "number",
		reply: (_msg, reason, reqId) => ({
			type: "scm_data",
			reqId,
			kind: "commitmsg",
			ok: false,
			error: failureText(reason),
		}),
	},

	new_chat: {
		correlation: "requestId",
		idKind: "string",

		reply: (_msg, _reason, requestId) => ({ type: "new_chat_result", requestId, ok: false }),
	},
	new_cli_chat: {
		correlation: "requestId",
		idKind: "string",
		reply: (_msg, _reason, requestId) => ({ type: "new_chat_result", requestId, ok: false }),
	},

	terminal_cli_paste: {
		correlation: "requestId",
		idKind: "string",
		reply: (msg, reason, requestId) => ({
			type: "terminal_cli_paste_result",
			requestId,
			terminalId: textField(msg, "terminalId"),
			ok: false,
			error: failureText(reason),
		}),
	},
	terminal_cli_control: {
		correlation: "requestId",
		idKind: "string",
		reply: (msg, reason, requestId) => ({
			type: "terminal_cli_control_result",
			requestId,
			terminalId: textField(msg, "terminalId"),
			conversationId: textField(msg, "conversationId"),
			ok: false,
			error: failureText(reason),
		}),
	},

	extension_inventory: {
		correlation: "reqId",
		idKind: "number",
		reply: (_msg, reason, reqId) => ({
			type: "extension_inventory_data",
			reqId,
			ok: false,
			entries: [],
			error: failureText(reason),
		}),
	},

	fetch_models: {
		correlation: "reqId",
		idKind: "number",
		reply: (_msg, reason, reqId) => ({ type: "fetch_models_result", reqId, ok: false, error: failureText(reason) }),
	},
	test_model_connection: {
		correlation: "reqId",
		idKind: "number",
		reply: (_msg, reason, reqId) => ({
			type: "test_model_connection_result",
			reqId,
			ok: false,
			error: failureText(reason),
		}),
	},
	refresh_provider_models: {
		correlation: "reqId",
		idKind: "number",
		reply: (_msg, reason, reqId) => ({ type: "refresh_provider_result", reqId, ok: false, error: failureText(reason) }),
	},
	refresh_builtin_models: {
		correlation: "reqId",
		idKind: "number",
		reply: (_msg, reason, reqId) => ({ type: "refresh_builtin_result", reqId, ok: false, error: failureText(reason) }),
	},
	append_builtin_model: {
		correlation: "reqId",
		idKind: "number",
		reply: (_msg, reason, reqId) => ({ type: "append_builtin_result", reqId, ok: false, error: failureText(reason) }),
	},
	clone_provider: {
		correlation: "reqId",
		idKind: "number",
		reply: (_msg, reason, reqId) => ({ type: "clone_provider_result", reqId, ok: false, error: failureText(reason) }),
	},
	enrich_models: {
		correlation: "reqId",
		idKind: "number",
		reply: (_msg, reason, reqId) => ({ type: "enrich_models_result", reqId, ok: false, error: failureText(reason) }),
	},
	abort_enrich_models: {
		correlation: "reqId",
		idKind: "number",
		reply: (_msg, reason, reqId) => ({ type: "enrich_models_result", reqId, ok: false, error: failureText(reason) }),
	},

	mcp_oauth_start: {
		correlation: "reqId",
		idKind: "string",
		reply: (msg, reason, reqId) => ({
			type: "mcp_oauth_result",
			reqId,
			status: "error",
			...(textField(msg, "id") ? { id: textField(msg, "id") } : {}),
			error: failureText(reason),
		}),
	},
	mcp_oauth_finish: {
		correlation: "reqId",
		idKind: "string",
		reply: (msg, reason, reqId) => ({
			type: "mcp_oauth_result",
			reqId,
			status: "error",
			...(textField(msg, "id") ? { id: textField(msg, "id") } : {}),
			error: failureText(reason),
		}),
	},
	mcp_oauth_status: {
		correlation: "reqId",
		idKind: "string",
		reply: (msg, reason, reqId) => ({
			type: "mcp_oauth_result",
			reqId,
			status: "error",
			...(textField(msg, "id") ? { id: textField(msg, "id") } : {}),
			error: failureText(reason),
		}),
	},
	mcp_oauth_cancel: {
		correlation: "reqId",
		idKind: "string",
		reply: (_msg, reason, reqId) => ({
			type: "mcp_oauth_result",
			reqId,
			status: "error",
			error: failureText(reason),
		}),
	},

	canvas_load: {
		correlation: "requestId",
		idKind: "string",
		reply: (msg, reason, requestId) => ({
			type: "canvas_error",
			code: "execution_error",
			message: failureText(reason),
			graphId: textField(msg, "id"),
			requestId,
		}),
	},
	canvas_save: {
		correlation: "requestId",
		idKind: "string",
		reply: (_msg, reason, requestId) => ({
			type: "canvas_error",
			code: "execution_error",
			message: failureText(reason),
			requestId,
		}),
	},
	canvas_trigger_list: {
		correlation: "requestId",
		idKind: "string",
		reply: (_msg, reason, requestId) => ({
			type: "canvas_trigger_result",
			requestId,
			ok: false,
			error: failureText(reason),
		}),
	},
	canvas_trigger_save: {
		correlation: "requestId",
		idKind: "string",
		reply: (_msg, reason, requestId) => ({
			type: "canvas_trigger_result",
			requestId,
			ok: false,
			error: failureText(reason),
		}),
	},
	canvas_trigger_toggle: {
		correlation: "requestId",
		idKind: "string",
		reply: (_msg, reason, requestId) => ({
			type: "canvas_trigger_result",
			requestId,
			ok: false,
			error: failureText(reason),
		}),
	},
	canvas_trigger_delete: {
		correlation: "requestId",
		idKind: "string",
		reply: (_msg, reason, requestId) => ({
			type: "canvas_trigger_result",
			requestId,
			ok: false,
			error: failureText(reason),
		}),
	},
	canvas_trigger_regenerate_token: {
		correlation: "requestId",
		idKind: "string",
		reply: (_msg, reason, requestId) => ({
			type: "canvas_trigger_result",
			requestId,
			ok: false,
			error: failureText(reason),
		}),
	},
	canvas_trigger_run: {
		correlation: "requestId",
		idKind: "string",
		reply: (_msg, reason, requestId) => ({
			type: "canvas_trigger_result",
			requestId,
			ok: false,
			error: failureText(reason),
		}),
	},

	preset_export: {
		correlation: "requestId",
		idKind: "string",
		reply: (_msg, reason, requestId) => ({
			type: "preset_export_result",
			requestId,
			ok: false,
			error: failureText(reason),
		}),
	},
	preset_import: {
		correlation: "requestId",
		idKind: "string",
		reply: (msg, reason, requestId) => ({
			type: "preset_import_result",
			requestId,
			ok: false,
			dryRun: msg.dryRun === true,
			error: failureText(reason),
		}),
	},
	preset_import_url: {
		correlation: "requestId",
		idKind: "string",
		reply: (msg, reason, requestId) => ({
			type: "preset_import_result",
			requestId,
			ok: false,
			dryRun: msg.dryRun === true,
			error: failureText(reason),
		}),
	},
	preset_catalog: {
		correlation: "requestId",
		idKind: "string",
		reply: (_msg, reason, requestId) => ({
			type: "preset_catalog_result",
			requestId,
			ok: false,
			entries: [],
			source: "",
			cached: false,
			fetchedAt: 0,
			error: failureText(reason),
		}),
	},
	preset_share: {
		correlation: "requestId",
		idKind: "string",
		reply: (_msg, reason, requestId) => ({
			type: "preset_share_result",
			requestId,
			ok: false,
			error: failureText(reason),
		}),
	},

	plugin_install_inspect: {
		correlation: "requestId",
		idKind: "string",
		reply: (msg, reason, requestId) => ({
			type: "plugin_install_inspect_result",
			requestId,
			source: textField(msg, "source"),
			kind: "invalid",
			suggestedId: "",
			installed: false,
			problem: "unknown",
			detail: failureText(reason),
		}),
	},
	plugin_catalog_sync: {
		correlation: "requestId",
		idKind: "string",
		reply: (_msg, reason, requestId) => ({
			type: "plugin_catalog_sync_result",
			requestId,
			ok: false,
			error: failureText(reason),
		}),
	},

	diff_sandbox: {
		correlation: "requestId",
		idKind: "string",
		reply: (msg, reason, requestId) => ({
			type: "sandbox_diff",
			diff: {
				requestId,
				sandboxId: "",
				path: textField(msg, "path"),
				added: [],
				modified: [],
				deleted: [],
				unchangedCount: 0,
				error: failureText(reason),
			},
		}),
	},

	remote_ssh_probe: {
		correlation: "reqId",
		idKind: "string",
		reply: (_msg, reason, reqId) => ({ type: "remote_ssh_probe_result", reqId, ok: false, error: failureText(reason) }),
	},
	remote_ssh_trust_host: {
		correlation: "reqId",
		idKind: "string",
		reply: (_msg, reason, reqId) => ({
			type: "remote_ssh_trust_host_result",
			reqId,
			ok: false,
			error: failureText(reason),
		}),
	},
	remote_ssh_list_dir: {
		correlation: "reqId",
		idKind: "string",
		reply: (msg, reason, reqId) => ({
			type: "remote_ssh_list_dir_result",
			reqId,
			ok: false,
			connectionId: textField(msg, "connectionId"),
			path: textField(msg, "path"),
			items: [],
			error: failureText(reason),
		}),
	},
	remote_ssh_install_tools: {
		correlation: "reqId",
		idKind: "string",
		reply: (msg, reason, reqId) => ({
			type: "remote_ssh_install_result",
			reqId,
			ok: false,
			connectionId: textField(msg, "connectionId"),
			tool: firstString(msg.tools),
			error: failureText(reason),
		}),
	},
	remote_ssh_list_profiles: {
		correlation: "reqId",
		idKind: "string",
		reply: (_msg, reason, reqId) => ({
			type: "remote_ssh_profiles_result",
			reqId,
			profiles: [],
			error: failureText(reason),
		}),
	},
};

export function requestReplyFor(type: string): RequestReply | undefined {
	if (!Object.hasOwn(REQUEST_REPLIES, type)) return undefined;
	return REQUEST_REPLIES[type as ClientMessage["type"]];
}

export function refuse(
	msg: RefusalRequest,
	reason: RefusalReason,
	send: (message: ServerMessage) => void,
): ServerMessage[] {
	const sent: ServerMessage[] = [];
	const push = (message: ServerMessage): void => {
		sent.push(message);
		send(message);
	};
	push({ type: "notice", level: "error", text: reason.text, textEn: reason.textEn ?? reason.text });

	const entry = requestReplyFor(msg.type);
	if (!entry) return sent;
	const value = entry.correlation === "reqId" ? msg.reqId : msg.requestId;
	if (entry.idKind === "number") {
		if (typeof value !== "number" || !Number.isSafeInteger(value)) return sent;
		push(entry.reply(msg, reason, value));
	} else {
		if (typeof value !== "string" || value.length === 0) return sent;
		push(entry.reply(msg, reason, value));
	}
	return sent;
}
