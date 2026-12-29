import { join } from "node:path";
import {
	decodeJwtPayload,
	errorText,
	expiryMs,
	isNetworkError,
	makeProvider,
	makeWindow,
	needsReauth,
	percent,
	readJson,
	requestJson,
} from "./util.mjs";

export const ID = "agy";
export const NAME = "Antigravity";

function oauthClientCreds() {
	return {
		clientId: process.env.ANTIGRAVITY_OAUTH_CLIENT_ID || "",
		clientSecret: process.env.ANTIGRAVITY_OAUTH_CLIENT_SECRET || "",
	};
}

const TOKEN_URL = "https://oauth2.googleapis.com/token";

const CLOUD_CODE_BASE = "https://cloudcode-pa.googleapis.com";
const CLOUD_CODE_METADATA = { ideType: "ANTIGRAVITY", platform: "PLATFORM_UNSPECIFIED", pluginType: "GEMINI" };

const tokenCache = new Map();

function readCredentials(home) {
	const files = [process.env.AGY_OAUTH_CREDS, join(home, ".gemini", "oauth_creds.json")].filter(
		(file) => typeof file === "string" && file.length > 0,
	);
	for (const file of files) {
		const data = readJson(file);
		if (!data || typeof data !== "object") continue;
		const access = String(data.access_token ?? "").trim();
		const refresh = String(data.refresh_token ?? "").trim();
		if (!access && !refresh) continue;
		return {
			file,
			access,
			refresh,

			expiresAt: expiryMs(data.expiry_date ?? data.expires_at ?? data.expiry),
			account: accountOf(data, home),
		};
	}
	return null;
}

function accountOf(data, home) {
	const claims = decodeJwtPayload(data.id_token);
	const fromToken = typeof claims?.email === "string" ? claims.email.trim() : "";
	if (fromToken) return fromToken;
	const accounts = readJson(join(home, ".gemini", "google_accounts.json"));
	return typeof accounts?.active === "string" ? accounts.active.trim() : "";
}

async function accessToken(host, cred, force = false) {
	const cached = tokenCache.get(cred.file);
	if (!force && cached && cached.expiresAt - 60_000 > Date.now()) return cached.access;
	if (!force && cred.access && cred.expiresAt - 60_000 > Date.now()) {
		tokenCache.set(cred.file, { access: cred.access, expiresAt: cred.expiresAt });
		return cred.access;
	}
	const { clientId, clientSecret } = oauthClientCreds();

	if (!cred.refresh || !clientId || !clientSecret) return cred.access;

	const data = await requestJson(host, TOKEN_URL, {
		method: "POST",
		headers: { "content-type": "application/x-www-form-urlencoded" },
		body: new URLSearchParams({
			grant_type: "refresh_token",
			client_id: clientId,
			client_secret: clientSecret,
			refresh_token: cred.refresh,
		}).toString(),
	});
	const access = String(data?.access_token ?? "");
	if (!access) throw new Error("续期没有返回 access_token");
	const expiresAt = Date.now() + (Number(data?.expires_in) || 3600) * 1000;
	tokenCache.set(cred.file, { access, expiresAt });
	return access;
}

function cloudCode(host, access, method, body) {
	return requestJson(host, `${CLOUD_CODE_BASE}/v1internal:${method}`, {
		method: "POST",
		headers: {
			authorization: `Bearer ${access}`,
			"content-type": "application/json",
			"user-agent": "antigravity",
		},
		body: JSON.stringify(body),
	});
}

async function withAuth(host, cred, run) {
	let access = await accessToken(host, cred);
	try {
		return await run(access);
	} catch (error) {
		const status = Number( (error)?.status);
		if (status !== 401 && status !== 403) throw error;
		access = await accessToken(host, cred, true);
		return run(access);
	}
}

function projectOf(codeAssist) {
	const raw = codeAssist?.cloudaicompanionProject;
	if (typeof raw === "string") return raw.trim();
	if (raw && typeof raw === "object" && typeof raw.id === "string") return raw.id.trim();
	return "";
}

function planOf(codeAssist) {
	for (const tier of [codeAssist?.paidTier, codeAssist?.currentTier]) {
		const name = tier && typeof tier === "object" && typeof tier.name === "string" ? tier.name.trim() : "";
		if (name && name !== NAME) return name;
	}
	return "";
}

function creditWindow(codeAssist) {
	const total = Number(codeAssist?.planInfo?.monthlyPromptCredits);
	const left = Number(codeAssist?.availablePromptCredits);
	if (!Number.isFinite(total) || total <= 0 || !Number.isFinite(left)) return null;
	const available = Math.min(total, Math.max(0, left));
	return makeWindow({
		id: "prompt-credits",
		label: `Prompt 额度 ${available}/${total}`,
		labelEn: `Prompt credits ${available}/${total}`,
		usedPercent: ((total - available) / total) * 100,
		remainingPercent: (available / total) * 100,
	});
}

const INTERNAL_MODEL_ID = /^(chat_|tab_)/;
const INTERNAL_MODEL_LISTS = ["tabModelIds", "audioTranscriptionModelIds"];

function isInternalModel(modelId, response) {
	if (!modelId || INTERNAL_MODEL_ID.test(modelId)) return true;
	return INTERNAL_MODEL_LISTS.some(
		(key) => Array.isArray(response?.[key]) && response[key].some((id) => String(id) === modelId),
	);
}

function familyOf(modelId, fallback) {
	if (/^claude/i.test(modelId)) return "Claude";
	if (/^gemini/i.test(modelId)) return "Gemini";
	if (/^(gpt|oss)/i.test(modelId)) return "GPT-OSS";
	if (/^o\d/i.test(modelId)) return "OpenAI";
	return fallback;
}

function modelWindows(response) {
	const models = response?.models && typeof response.models === "object" ? response.models : {};

	const pools = new Map();
	for (const [modelId, raw] of Object.entries(models)) {
		if (!raw || typeof raw !== "object") continue;
		if (isInternalModel(modelId, response)) continue;
		const info =  (raw);
		const quota = info.quotaInfo;
		if (!quota || typeof quota !== "object") continue;
		const exhausted = quota.isExhausted === true;
		const left = percent(quota.remainingFraction ?? quota.remaining_fraction, { fraction: true });
		if (left === null && !exhausted) continue;
		const remaining = exhausted ? 0 :  (left);
		const resetAt = String(quota.resetTime ?? "");
		const label = String(info.displayName ?? "").trim() || modelId;
		const key = `${remaining}|${resetAt}`;
		const pool = pools.get(key) ?? { remaining, resetAt, labels: [], families: [] };
		if (!pool.labels.includes(label)) pool.labels.push(label);
		const family = familyOf(modelId, label);
		if (!pool.families.includes(family)) pool.families.push(family);
		pools.set(key, pool);
	}

	const windows = [];
	for (const pool of pools.values()) {
		const families = [...pool.families].sort((a, b) => a.localeCompare(b));
		const label =
			pool.labels.length === 1 ? pool.labels[0] : families.length === 1 ? families[0] : families.join(" / ");
		windows.push(
			makeWindow({
				id: `pool:${pool.remaining}:${pool.resetAt}`,
				label,
				labelEn: label,
				usedPercent: 100 - pool.remaining,
				remainingPercent: pool.remaining,
				resetAt: pool.resetAt,
				note: pool.labels.join(", "),
			}),
		);
	}

	windows.sort((a, b) => (a.remainingPercent ?? 101) - (b.remainingPercent ?? 101) || a.label.localeCompare(b.label));
	return windows;
}

export async function collect({ host, home }) {
	const cred = readCredentials(home);
	if (!cred) {
		return makeProvider(ID, {
			name: NAME,
			status: "signed-out",
			hint: "未检测到 Antigravity 登录态（~/.gemini/oauth_creds.json）。在终端跑一次 agy 并登录后即可自动出现。",
			hintEn: "No Antigravity login found (~/.gemini/oauth_creds.json). Run agy once in a terminal and sign in.",
		});
	}

	try {
		const data = await withAuth(host, cred, async (access) => {
			const codeAssist = await cloudCode(host, access, "loadCodeAssist", { metadata: CLOUD_CODE_METADATA });
			const project = projectOf(codeAssist);
			let models = {};
			try {
				models = await cloudCode(host, access, "fetchAvailableModels", project ? { project } : {});
			} catch (error) {

				if (!creditWindow(codeAssist)) throw error;
			}
			return { codeAssist, models };
		});

		const credits = creditWindow(data.codeAssist);
		const windows = [...(credits ? [credits] : []), ...modelWindows(data.models)];
		return makeProvider(ID, {
			name: NAME,
			status: windows.length ? "ok" : "empty",
			account: cred.account,
			plan: planOf(data.codeAssist),
			source: cred.file,
			windows,
			hint: windows.length ? "" : "这个账号没有可用的额度窗口（可能没开通 Antigravity 套餐）。",
			hintEn: windows.length ? "" : "No quota windows for this account (no Antigravity plan on it?).",
		});
	} catch (error) {
		const message = errorText(error);
		const network = isNetworkError(error);
		const expired = !network && needsReauth(error);
		return makeProvider(ID, {
			name: NAME,
			status: network ? "network" : expired ? "expired" : "error",
			account: cred.account,
			source: cred.file,
			error: message,
			hint: network
				? "连不上 Google（网络不可达），开代理/VPN 后点刷新。"
				: expired
					? "登录态已失效，在终端跑一次 agy 重新登录。"
					: "查询额度失败，稍后重试。",
			hintEn: network
				? "Cannot reach Google (network unreachable). Turn on your proxy/VPN and refresh."
				: expired
					? "Login expired. Run agy once in a terminal to sign in again."
					: "Failed to query quota; retry later.",
		});
	}
}
