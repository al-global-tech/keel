import { existsSync, readFileSync } from "node:fs";

export function readJson(file) {
	try {
		if (!existsSync(file)) return null;
		return JSON.parse(readFileSync(file, "utf8"));
	} catch {
		return null;
	}
}

export function toIso(value) {
	if (value == null || value === "") return "";
	const asNumber = typeof value === "number" ? value : Number(value);
	if (Number.isFinite(asNumber) && asNumber > 0) {
		const ms = asNumber < 1e12 ? asNumber * 1000 : asNumber;
		const date = new Date(ms);
		return Number.isNaN(date.getTime()) ? "" : date.toISOString();
	}
	const parsed = Date.parse(String(value));
	return Number.isFinite(parsed) ? new Date(parsed).toISOString() : "";
}

export function expiryMs(value) {
	const iso = toIso(value);
	if (!iso) return 0;
	const ms = Date.parse(iso);
	return Number.isFinite(ms) ? ms : 0;
}

export function percent(value, opts = {}) {
	if (value === null || value === undefined || value === "") return null;
	if (typeof value === "string" && !value.trim()) return null;
	const n = Number(value);
	if (!Number.isFinite(n)) return null;
	const scaled = opts.fraction ? n * 100 : n;
	return Math.min(100, Math.max(0, scaled));
}

export function decodeJwtPayload(token) {
	const parts = String(token ?? "").split(".");
	if (parts.length < 2) return null;
	try {
		const base64 = parts[1].replace(/-/g, "+").replace(/_/g, "/");
		return JSON.parse(Buffer.from(base64, "base64").toString("utf8"));
	} catch {
		return null;
	}
}

export function errorText(error) {
	const raw = error instanceof Error ? error.message : String(error ?? "");
	return raw.replace(/(sk-[A-Za-z0-9_-]{8,}|ey[A-Za-z0-9_-]{20,})/g, "***").slice(0, 300);
}

export async function requestJson(host, url, init = {}) {
	const { timeoutMs = 12_000, ...rest } = init;
	let timer = null;
	const timeout = new Promise((_, reject) => {
		timer = setTimeout(() => reject(new Error(`请求超时：${new URL(url).host}`)), timeoutMs);
	});
	try {
		const res = await Promise.race([host.net.fetch(url, rest), timeout]);
		const status = Number(res?.status) || 0;
		const text = typeof res?.text === "string" ? res.text : "";
		let data = null;
		if (text) {
			try {
				data = JSON.parse(text);
			} catch {
				data = null;
			}
		}
		if (res?.error) throw new Error(String(res.error));

		if (!res?.ok || (status >= 400 && status <= 599)) {
			const err =  (new Error(""));
			err.status = status;
			const inner = data?.error;

			const message =
				(typeof inner === "object" ? inner?.message : "") ||
				data?.error_description ||
				(typeof inner === "string" ? inner : "") ||
				(typeof data?.detail === "string" ? data.detail : "") ||
				(typeof data?.message === "string" ? data.message : "") ||
				text.slice(0, 200) ||
				`HTTP ${status || "?"}`;
			const code =
				(typeof inner === "object" ? inner?.code : "") ||
				(typeof data?.code === "string" ? data.code : "") ||
				(typeof data?.error === "string" ? data.error : "") ||
				"";
			err.message = String(message);
			err.code = String(code);
			throw err;
		}
		return data ?? {};
	} finally {
		if (timer) clearTimeout(timer);
	}
}

export function isNetworkError(error) {
	const e =  (
		error ?? {}
	);
	const text = [e.message, e.code, e.cause?.message, e.cause?.code].filter(Boolean).join(" ");
	if (/invalid_grant|invalid_client|token_expired|authentication_error|unauthenticated/i.test(text)) return false;
	return /fetch failed|请求超时|timeout|timed out|ECONN|ETIMEDOUT|ENOTFOUND|EAI_AGAIN|socket|TLS|network|aborted/i.test(
		text,
	);
}

export function needsReauth(error) {
	const e =  (error ?? {});
	const code = String(e.code ?? "").toLowerCase();
	if (
		[
			"invalid_grant",
			"invalid_client",
			"token_expired",
			"unauthenticated",
			"authentication_error",
			"expired_token",
		].includes(code)
	)
		return true;
	if (e.status === 401) return true;
	return /invalid_grant|token_expired|unauthenticated|authentication_error|invalid token|not logged in/i.test(
		String(e.message ?? ""),
	);
}

export function makeWindow(input) {
	const used = percent(input.usedPercent);
	const remaining = input.remainingPercent != null ? percent(input.remainingPercent) : used != null ? 100 - used : null;
	return {
		id: input.id,
		label: input.label,
		labelEn: input.labelEn,
		usedPercent: used,
		remainingPercent: remaining,
		resetAt: input.resetAt ? toIso(input.resetAt) : "",
		note: input.note ?? "",
	};
}

export function makeProvider(id, patch) {
	return {
		id,
		name: patch.name ?? id,
		status: patch.status ?? "ok",
		account: patch.account ?? "",
		plan: patch.plan ?? "",
		source: patch.source ?? "",
		windows: Array.isArray(patch.windows) ? patch.windows : [],
		balance: patch.balance ?? null,
		extra: Array.isArray(patch.extra) ? patch.extra : [],
		error: patch.error ?? "",
		hint: patch.hint ?? "",

		hintEn: patch.hintEn ?? "",
		checkedAt: new Date().toISOString(),
	};
}
