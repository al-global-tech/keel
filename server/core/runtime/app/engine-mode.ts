export const PI_ENGINE_ATTACH_ENV = "KEEL_PI_ENGINE_ATTACH";

export function resolvePiEngineAttach(env: Record<string, string | undefined> = process.env): boolean {
	return env[PI_ENGINE_ATTACH_ENV]?.trim() !== "0";
}
