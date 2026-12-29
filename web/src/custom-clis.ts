import { requestJson } from "./api-client";
import type { SavedCustomCli } from "./types";

interface CliListResponse {
	clis?: SavedCustomCli[];
}

const failure = (error: { serverError?: string; error?: string; code?: string }): Error =>
	new Error(error.serverError || error.error || error.code || "custom cli request failed");

export async function fetchCustomClis(signal?: AbortSignal): Promise<SavedCustomCli[]> {
	const data = await requestJson<CliListResponse>("/api/custom-clis", {
		...(signal ? { signal } : {}),
		errorFor: failure,
	});
	return Array.isArray(data.clis) ? data.clis : [];
}

export async function saveCustomCli(input: {
	id?: string;
	name?: string;
	executable: string;
	args?: string[];
}): Promise<SavedCustomCli[]> {
	const data = await requestJson<CliListResponse>("/api/custom-clis", {
		method: "POST",
		body: input,
		errorFor: failure,
	});
	return Array.isArray(data.clis) ? data.clis : [];
}

export async function deleteCustomCli(id: string): Promise<SavedCustomCli[]> {
	const data = await requestJson<CliListResponse>(`/api/custom-clis/${encodeURIComponent(id)}`, {
		method: "DELETE",
		errorFor: failure,
	});
	return Array.isArray(data.clis) ? data.clis : [];
}
