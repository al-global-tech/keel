import { apiFetch, readApiFailure } from "./api-client";

export interface UploadedAttachment {
	hash: string;
	url: string;
	size: number;
	mimeType: string;
}

function base64ToBytes(base64: string): ArrayBuffer {
	const clean = base64.replace(/^data:[^;]*;base64,/, "");
	const binary = atob(clean);
	const buffer = new ArrayBuffer(binary.length);
	const view = new Uint8Array(buffer);
	for (let i = 0; i < binary.length; i++) view[i] = binary.charCodeAt(i);
	return buffer;
}

export async function uploadAttachment(input: {
	data: string;
	name: string;
	mimeType?: string;
	clientId?: string;
}): Promise<UploadedAttachment> {
	const params = new URLSearchParams({ name: input.name });
	if (input.mimeType) params.set("mimeType", input.mimeType);
	if (input.clientId) params.set("clientId", input.clientId);
	const response = await apiFetch(`/api/attachment?${params.toString()}`, {
		method: "POST",
		headers: { "Content-Type": "application/octet-stream" },
		rawBody: base64ToBytes(input.data),
	});
	if (!response.ok) {
		const failure = await readApiFailure(response);
		throw new Error(failure.error);
	}
	const body = (await response.json()) as Partial<UploadedAttachment>;
	if (!body.hash || !body.url) throw new Error("Attachment upload returned no hash");
	return {
		hash: body.hash,
		url: body.url,
		size: typeof body.size === "number" ? body.size : 0,
		mimeType: body.mimeType ?? input.mimeType ?? "application/octet-stream",
	};
}
