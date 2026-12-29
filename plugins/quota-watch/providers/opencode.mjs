import { join } from "node:path";
import { errorText, isNetworkError, makeProvider, makeWindow, needsReauth, readJson, requestJson } from "./util.mjs";

export const ID = "opencode";
export const NAME = "OpenCode";
export const NAME_EN = "OpenCode";

const STATUS_URL = "https://opencode.ai/inference/go/v1/usage";

const PLAN_LABEL = { go: "Go", "go-plus": "Go Plus", "go-teams": "Go Teams" };

function candidates(home) {
	const list = [];
	const envDir = String(process.env.OPENCODE_DATA_DIR ?? "").trim();
	if (envDir) list.push(join(envDir, "auth.json"));
	const xdg = String(process.env.XDG_DATA_HOME ?? "").trim();
	if (xdg) list.push(join(xdg, "opencode", "auth.json"));
	list.push(join(home, ".local", "share", "opencode", "auth.json"));
	list.push(join(home, "Library", "Application Support", "opencode", "auth.json"));
	list.push(join(home, "AppData", "Roaming", "opencode", "auth.json"));
	const appData = String(process.env.APPDATA ?? "").trim();
	if (appData) list.push(join(appData, "opencode", "auth.json"));
	return list;
}

function readAuth(home) {
	for (const file of candidates(home)) {
		const data = readJson(file);
		if (data && typeof data === "object" && !Array.isArray(data)) return { file, data };
	}
	return null;
}

function describeEntry(id, entry) {
	if (typeof entry === "string") return entry.trim() ? "API Key 已配置" : "";
	if (!entry || typeof entry !== "object") return "";
	const type = String(entry.type ?? "").toLowerCase();
	if (type === "oauth") {
		const access = String(entry.access ?? entry.accessToken ?? "").trim();
		const refresh = String(entry.refresh ?? entry.refreshToken ?? "").trim();
		const expiresRaw = entry.expires ?? entry.expiresAt ?? entry.expiry;
		const expiresMs =
			typeof expiresRaw === "number" && Number.isFinite(expiresRaw)
				? expiresRaw < 1e12
					? expiresRaw * 1000
					: expiresRaw
				: Date.parse(String(expiresRaw ?? ""));
		if (!access && !refresh) return "";
		if (Number.isFinite(expiresMs) && expiresMs > 0 && expiresMs <= Date.now()) return "OAuth 已过期";
		return "OAuth 已登录";
	}
	for (const field of ["key", "apiKey", "api_key", "token", "access", "accessToken"]) {
		const value = entry[field];
		if (typeof value === "string" && value.trim()) return "API Key 已配置";
	}
	if (type === "api") return "API Key 已配置";
	return "";
}

function keyFromPiEntry(entry) {
	if (typeof entry === "string") return entry.trim();
	if (!entry || typeof entry !== "object") return "";
	for (const field of ["key", "apiKey", "api_key"]) {
		const value = entry[field];
		if (typeof value === "string" && value.trim()) return value.trim();
	}
	const list = Array.isArray(entry.keys) ? entry.keys : [];
	if (list.length) {
		const active = list.find((item) => item && item.name === entry.activeKeyName);
		const picked = keyFromPiEntry(active ?? list[0]);
		if (picked) return picked;
	}
	return "";
}

function resolveKey(host, settings, home) {
	const direct = settings?.opencodeKey;
	if (typeof direct === "string" && direct.trim()) return direct.trim();
	try {
		const secret = host.secrets?.get?.("setting:opencodeKey");
		if (typeof secret === "string" && secret.trim()) return secret.trim();
	} catch {

	}
	const env = process.env.OPENCODE_API_KEY;
	if (typeof env === "string" && env.trim()) return env.trim();
	const configured = String(process.env.PI_CODING_AGENT_DIR ?? "").trim();
	const agentDir = !configured
		? join(home, ".pi", "agent")
		: configured === "~"
			? home
			: /^~[/\\]/.test(configured)
				? join(home, configured.slice(2))
				: configured;
	for (const file of ["auth.json", "provider-keys.json"]) {
		const data = readJson(join(agentDir, file));
		if (!data || typeof data !== "object") continue;
		for (const [name, value] of Object.entries(data)) {
			if (!/opencode/i.test(name)) continue;
			const found = keyFromPiEntry(value);
			if (found) return found;
		}
	}
	return "";
}

function meterWindow(id, label, labelEn, meter) {
	if (meter?.percent === null || meter?.percent === undefined || meter?.percent === "") return null;
	const used = Number(meter.percent);
	if (!Number.isFinite(used)) return null;
	return makeWindow({
		id,
		label,
		labelEn,
		usedPercent: Math.min(100, Math.max(0, used)),
		resetAt: meter?.resetsAt ?? "",
	});
}

function planOf(status) {
	const product = String(status?.product ?? "")
		.trim()
		.toLowerCase();
	return PLAN_LABEL[product] ?? (product || "Go");
}

export async function collect({ host, settings = {}, home }) {
	const found = readAuth(home);
	const extra = [];
	if (found) {
		for (const [id, entry] of Object.entries(found.data)) {
			if (id.startsWith("_") || id.startsWith("$")) continue;
			const value = describeEntry(id, entry);
			if (!value) continue;
			extra.push({ label: id, labelEn: id, value });
		}

		extra.sort((a, b) => (a.label === "opencode" ? -1 : b.label === "opencode" ? 1 : 0));
	}
	const source = found?.file ?? "";

	const localOnly = (patch = {}) => makeProvider(ID, { name: NAME, status: "ok", source, extra, ...patch });

	const key = resolveKey(host, settings, home);
	if (!key) {
		if (!extra.length) {
			return makeProvider(ID, {
				name: NAME,
				status: "signed-out",
				hint: "未检测到 OpenCode 登录态（auth.json）与 API Key。在终端跑一次 opencode 并登录 / 配置模型 Key 后即可自动出现。",
				hintEn: "No OpenCode auth found (auth.json) and no API key. Run opencode once and sign in first.",
			});
		}
		return localOnly({
			hint: "未找到 OpenCode API Key（本机 pi 凭据或插件设置），只显示本机登录态；订阅剩余额度需要 Key 才能查询。",
			hintEn: "No OpenCode API key found; showing local login state only.",
		});
	}

	let status;
	try {
		status = await requestJson(host, STATUS_URL, {
			headers: { Authorization: `Bearer ${key}`, Accept: "application/json" },
		});
	} catch (error) {
		const message = errorText(error);
		if (needsReauth(error)) {
			return makeProvider(ID, {
				name: NAME,
				status: "expired",
				source,
				extra,
				error: message,
				hint: "OpenCode Key 已失效：去 Console 重新生成一把，更新本机 pi 凭据或插件设置里的 Key。",
				hintEn: "OpenCode key expired. Regenerate one in the Console and update it.",
			});
		}
		if (error?.status === 403) {
			return makeProvider(ID, {
				name: NAME,
				status: "unsupported",
				source,
				extra,
				error: message,
				hint: "该 Key 没有 Go 订阅权限：请确认账号已订阅 Go，或改用订阅者的个人 API Key。",
				hintEn: "This key has no Go subscription access. Check the subscription or use a member's personal API key.",
			});
		}
		const network = isNetworkError(error);
		return makeProvider(ID, {
			name: NAME,
			status: network ? "network" : "error",
			source,
			extra,
			error: message,
			hint: network ? "网络不可达：开代理 / 换网络后重试。" : "查询额度失败，稍后重试。",
			hintEn: network ? "Network unreachable: retry behind a proxy." : "Quota request failed; retry later.",
		});
	}

	const meters = status?.usage ?? {};
	const windows = [
		meterWindow("five-hour", "5 小时窗口", "5-hour window", meters.rolling),
		meterWindow("weekly", "每周窗口", "Weekly window", meters.weekly),
		meterWindow("monthly", "每月窗口", "Monthly window", meters.monthly),
	].filter(Boolean);
	const plan = planOf(status);
	if (!windows.length) {
		return makeProvider(ID, {
			name: NAME,
			status: "error",
			source,
			extra,
			error: "接口未返回 usage 额度窗口",
			hint: "OpenCode 用量接口没有返回可识别的额度数据，请稍后重试。",
			hintEn: "The OpenCode usage endpoint returned no recognizable quota windows. Retry later.",
		});
	}
	const endsAt = String(meters.monthly?.resetsAt ?? "");
	const renewal = endsAt.length >= 10 ? ` · ${endsAt.slice(5, 10)} 续期` : "";
	host.log?.(
		"info",
		`[quota-watch] OpenCode ${plan}：${windows.map((w) => `${w.label}剩 ${Number(w.remainingPercent).toFixed(1)}%`).join(" / ")}`,
	);
	return makeProvider(ID, {
		name: NAME,
		status: "ok",
		plan: `${plan}${renewal}`,
		source,
		windows,
		extra,
		hint: "",
		hintEn: "",
	});
}
