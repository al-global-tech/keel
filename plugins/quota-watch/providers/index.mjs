import { homedir } from "node:os";
import { join } from "node:path";
import * as agy from "./agy.mjs";
import * as claude from "./claude.mjs";
import * as codex from "./codex.mjs";
import * as deepseek from "./deepseek.mjs";
import * as opencode from "./opencode.mjs";
import { errorText, isNetworkError, makeProvider, readJson } from "./util.mjs";

const PER_PROVIDER_TIMEOUT_MS = 30_000;

function flag(settings, key) {
	const value = settings?.[key];
	return value === undefined ? true : value !== false && value !== "false";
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

function resolveDeepSeekKey(host, settings, home) {
	const direct = settings?.deepseekKey;
	if (typeof direct === "string" && direct.trim()) return direct.trim();
	try {
		const secret = host.secrets?.get?.("setting:deepseekKey");
		if (typeof secret === "string" && secret.trim()) return secret.trim();
	} catch {

	}
	const env = process.env.DEEPSEEK_API_KEY;
	if (typeof env === "string" && env.trim()) return env.trim();
	for (const file of ["auth.json", "provider-keys.json"]) {
		const data = readJson(join(home, ".pi", "agent", file));
		if (!data || typeof data !== "object") continue;
		for (const [name, value] of Object.entries(data)) {
			if (!/deepseek/i.test(name)) continue;
			const found = keyFromPiEntry(value);
			if (found) return found;
		}
	}
	return "";
}

function withTimeout(promise, id) {
	return new Promise((resolve, reject) => {
		const timer = setTimeout(() => reject(new Error(`${id} 查询超时`)), PER_PROVIDER_TIMEOUT_MS);
		promise.then(
			(value) => {
				clearTimeout(timer);
				resolve(value);
			},
			(error) => {
				clearTimeout(timer);
				reject(error);
			},
		);
	});
}

const SOURCES = [
	{
		id: claude.ID,
		name: claude.NAME,
		setting: "claudeEnabled",
		kind: "subscription",
		run: ({ host, home }) => claude.collect({ host, home }),
	},
	{
		id: codex.ID,
		name: codex.NAME,
		setting: "codexEnabled",
		kind: "subscription",
		run: ({ host, home }) => codex.collect({ host, home }),
	},
	{
		id: deepseek.ID,
		name: deepseek.NAME,
		setting: "deepseekEnabled",

		kind: "balance",
		run: ({ host, settings, home }) => deepseek.collect({ host, apiKey: resolveDeepSeekKey(host, settings, home) }),
	},
	{
		id: opencode.ID,
		name: opencode.NAME,
		setting: "opencodeEnabled",

		kind: "subscription",
		run: ({ host, settings, home }) => opencode.collect({ host, settings, home }),
	},
	{
		id: agy.ID,
		name: agy.NAME,
		setting: "agyEnabled",

		kind: "subscription",
		run: ({ host, home }) => agy.collect({ host, home }),
	},
];

export function isBalanceSource(id) {
	const wanted = String(id ?? "").trim();
	return SOURCES.some((entry) => entry.id === wanted && entry.kind === "balance");
}

function emptySnapshot() {
	return { providers: [], updatedAt: new Date().toISOString() };
}

export async function collectActive({ host, settings, home = homedir(), id }) {
	const wanted = String(id ?? "").trim();
	const source = SOURCES.find((entry) => entry.id === wanted);
	if (!source || !flag(settings, source.setting)) return emptySnapshot();

	const provider = await withTimeout(source.run({ host, settings, home }), source.id).catch((error) => {
		const message = errorText(error);
		host.log?.("warn", `[quota-watch] ${source.id} 查询失败：${message}`);
		const network = isNetworkError(error);
		return makeProvider(source.id, {
			name: source.name,
			status: network ? "network" : "error",
			error: message,
			hint: network ? "网络不可达：开代理 / 换网络后重试。" : "查询额度失败，稍后重试。",
			hintEn: network ? "Network unreachable: retry behind a proxy." : "Quota request failed; retry later.",
		});
	});

	return { providers: [provider], updatedAt: new Date().toISOString() };
}

export function toText(snapshot) {
	const lines = [];
	const providers = Array.isArray(snapshot?.providers) ? snapshot.providers : [];
	if (!providers.length) return "当前模型没有对应的额度来源（额度看板只查当前供应商）。";
	for (const provider of providers) {
		const head = [provider.name, provider.plan, provider.account].filter(Boolean).join(" · ");
		if (provider.status === "signed-out") {
			lines.push(`- ${head}: 未登录 / 未配置（${provider.hint || "无提示"}）`);
			continue;
		}
		if (provider.status === "error" || provider.status === "expired") {
			lines.push(`- ${head}: 查询失败（${provider.error || provider.hint}）`);
			continue;
		}
		const parts = [];
		for (const win of provider.windows ?? []) {
			const remaining = Number(win.remainingPercent);
			const pct = Number.isFinite(remaining) ? `${remaining.toFixed(remaining < 10 ? 1 : 0)}%` : "未知";
			const reset = win.resetAt ? `，${win.resetAt} 重置` : "";
			parts.push(`${win.label} 剩余 ${pct}${reset}`);
		}
		if (provider.balance) {
			const amount =
				provider.balance.text || `${provider.balance.currency} ${Number(provider.balance.amount).toFixed(2)}`;
			parts.push(`余额 ${amount}`);
		}
		if (Array.isArray(provider.extra)) {
			for (const item of provider.extra) {
				if (item?.label && item?.value) parts.push(`${item.label} ${item.value}`);
			}
		}
		lines.push(`- ${head}: ${parts.length ? parts.join("；") : "无窗口数据"}`);
	}
	return lines.length ? lines.join("\n") : "没有可用的额度来源。";
}
