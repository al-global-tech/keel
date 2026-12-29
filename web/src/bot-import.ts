import { deviceGroupRequest } from "./components/DeviceGroupSection";

export interface BotImportResult {
	name: string;
	imported: number;
	skipped: number;
}

export async function importBotBundle(file: File, signal?: AbortSignal): Promise<BotImportResult> {
	let bundle: unknown;
	try {
		bundle = JSON.parse(await file.text());
	} catch {
		throw new Error("Bot bundle is not valid JSON");
	}
	const data = await deviceGroupRequest<{ bot?: { name?: string }; imported?: number; skipped?: number }>(
		"bot-import",
		signal ?? new AbortController().signal,
		{ bundle },
	);
	window.dispatchEvent(new CustomEvent("pi-web-ui:device-bots-changed"));
	return { name: data?.bot?.name ?? file.name, imported: data?.imported ?? 0, skipped: data?.skipped ?? 0 };
}
