export const AUTH_LOGIN_PATH = "/__pi/auth";
export const AUTH_ERROR_PARAM = "auth_error";

const STRIP_PARAMS = ["token", "__tried_cached_token", AUTH_ERROR_PARAM];

export function sanitizeNextPath(raw: unknown): string {
	if (typeof raw !== "string") return "/";
	const value = raw.trim();
	if (!value.startsWith("/") || value.startsWith("//") || value.includes("\\")) return "/";

	if (/[\u0000-\u001f\u007f]/.test(value)) return "/";
	try {
		const url = new URL(value, "http://pi-web-ui.invalid");
		for (const key of STRIP_PARAMS) url.searchParams.delete(key);
		const path = `${url.pathname}${url.search}${url.hash}`;
		return path.startsWith("/") && !path.startsWith("//") ? path : "/";
	} catch {
		return "/";
	}
}

export function loginFailureLocation(next: unknown): string {
	const path = sanitizeNextPath(next);
	const url = new URL(path, "http://pi-web-ui.invalid");
	url.searchParams.set(AUTH_ERROR_PARAM, "1");
	return `${url.pathname}${url.search}${url.hash}`;
}
