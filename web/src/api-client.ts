import { clearAuthToken, withToken } from "./auth-token";
import { appUrl } from "./base-url";

export interface ApiFailure {
	status: number;

	serverError: string;

	error: string;
	code: string;
	detail: string;

	body: unknown;
}

export class ApiError extends Error {
	constructor(
		readonly status: number,
		message: string,
		readonly code = "",
		readonly detail = "",
		readonly body: unknown = null,
	) {
		super(message);
		this.name = "ApiError";
	}
}

export interface ApiRequestInit extends Omit<RequestInit, "body"> {

	body?: unknown;

	rawBody?: BodyInit;

	errorFor?: (failure: ApiFailure) => Error;
}

export function apiUrl(path: string): string {
	return withToken(appUrl(path));
}

export function apiFetch(path: string, init: ApiRequestInit = {}): Promise<Response> {
	const { body, rawBody, errorFor: _errorFor, headers, ...rest } = init;
	const options: RequestInit = { ...rest };
	if (headers) options.headers = headers;
	if (rawBody !== undefined) {
		options.method = rest.method ?? "POST";
		options.body = rawBody;
	} else if (body !== undefined) {
		options.method = rest.method ?? "POST";
		options.headers = { "Content-Type": "application/json", ...headers };
		options.body = JSON.stringify(body);
	}

	if (Object.keys(options).length === 0) return fetch(apiUrl(path));
	return fetch(apiUrl(path), { credentials: "same-origin", ...options });
}

export async function readApiFailure(response: Response): Promise<ApiFailure> {
	const body: unknown = await response.json().catch(() => null);
	const record = (body ?? {}) as Record<string, unknown>;
	const text = (key: string) => (typeof record[key] === "string" && record[key] ? (record[key] as string) : "");
	const serverError = text("error") || text("message");
	return {
		status: response.status,
		serverError,
		error: serverError || `HTTP ${response.status}`,
		code: text("code"),
		detail: text("detail"),
		body,
	};
}

export async function requestJson<T = unknown>(path: string, init: ApiRequestInit = {}): Promise<T> {
	const response = await apiFetch(path, init);
	if (!response.ok) {
		const failure = await readApiFailure(response);
		if (init.errorFor) throw init.errorFor(failure);
		throw new ApiError(failure.status, failure.error, failure.code, failure.detail, failure.body);
	}
	return (await response.json().catch(() => ({}))) as T;
}

export async function logoutAuthSession(): Promise<void> {
	try {
		await requestJson("/__pi/session/logout", { method: "POST" });
	} finally {
		clearAuthToken();
	}
}

export async function revokeAuthSessions(body: {
	all?: boolean;
	id?: string;
}): Promise<{ revoked?: number | boolean }> {
	const result = await requestJson<{ ok: boolean; revoked?: number | boolean }>("/__pi/session/revoke", { body });
	if (body.all) clearAuthToken();
	return result;
}
