import { getMobileRuntime, isMobileServerUrl } from "./mobile-runtime";

const KEY = "pi-web-ui:token";

export function initAuthToken(): void {
	if (getMobileRuntime()) return;
	try {
		const url = new URL(window.location.href);
		const t = url.searchParams.get("token");
		if (t) {
			localStorage.setItem(KEY, t.trim());
			url.searchParams.delete("token");
			url.searchParams.delete("__tried_cached_token");
			window.history.replaceState(null, "", url.toString());
		}
	} catch {}
}

function authToken(): string {
	try {
		return localStorage.getItem(KEY) ?? "";
	} catch {
		return "";
	}
}

export function clearAuthToken(): void {
	try {
		localStorage.removeItem(KEY);
	} catch {}
	try {
		const url = new URL(window.location.href);
		if (!url.searchParams.has("token")) return;
		url.searchParams.delete("token");
		url.searchParams.delete("__tried_cached_token");
		window.history.replaceState(null, "", url.toString());
	} catch {}
}

export function withToken(url: string): string {
	const mobile = getMobileRuntime();
	if (mobile) {
		if (!mobile.token || !isMobileServerUrl(url)) return url;
		const authenticated = new URL(url);
		authenticated.searchParams.set("token", mobile.token);
		return authenticated.href;
	}
	const t = authToken();
	if (!t) return url;
	return `${url}${url.includes("?") ? "&" : "?"}token=${encodeURIComponent(t)}`;
}
