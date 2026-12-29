const MODEL_RULES = [
	{ id: "deepseek", test: /deepseek/i },
	{ id: "claude", test: /claude|anthropic|-opus|-sonnet|-haiku/i },
	{ id: "codex", test: /codex|openai|(^|[/\s-])gpt|(^|[/\s-])o[134]([/\s-]|$)|chatgpt/i },

	{ id: "opencode", test: /opencode|iceman|contributor/i },
];

const SHORT = { claude: "CL", codex: "CX", deepseek: "DS", opencode: "OC", agy: "AG" };

const LABEL = {
	claude: { zh: "Claude Code", en: "Claude Code" },
	codex: { zh: "Codex", en: "Codex" },
	deepseek: { zh: "DeepSeek", en: "DeepSeek" },
	opencode: { zh: "OpenCode", en: "OpenCode" },
	agy: { zh: "Antigravity", en: "Antigravity" },
};

const ENGINE_TO_PROVIDER = {
	codex: "codex",
	claude: "claude",

	"claude-code": "claude",
	agy: "agy",
};

export function providerFromModel(model) {
	const text = String(model ?? "").trim();
	if (!text) return "";
	const slash = text.indexOf("/");
	const segment = (slash === -1 ? text : text.slice(0, slash)).trim();
	if (/opencode/i.test(segment)) return "opencode";
	for (const rule of MODEL_RULES) {
		if (rule.test.test(text)) return rule.id;
	}
	return "";
}

export function providerFromContext(model, engine) {
	const eng = String(engine ?? "")
		.trim()
		.toLowerCase();
	const byEngine = ENGINE_TO_PROVIDER[eng];
	if (byEngine) return byEngine;
	return providerFromModel(model);
}

export function providerShort(id) {
	return (
		SHORT[id] ??
		String(id ?? "")
			.slice(0, 2)
			.toUpperCase()
	);
}

export function providerLabel(id, zh) {
	const entry = LABEL[id];
	if (!entry) return id;
	return zh ? entry.zh : entry.en;
}

function remainingOf(win) {
	const raw = win?.remainingPercent;
	if (raw === null || raw === undefined || raw === "") return null;
	const n = Number(raw);
	return Number.isFinite(n) ? n : null;
}

function pctText(remaining) {
	return remaining < 20 ? remaining.toFixed(1) : String(Math.round(remaining));
}

export function tightestWindow(provider) {
	let best = null;
	for (const win of provider?.windows ?? []) {
		const remaining = remainingOf(win);
		if (remaining === null) continue;
		if (!best || remaining < best.remaining) best = { window: win, remaining };
	}
	return best;
}

function describeProvider(provider, zh) {
	const tightest = tightestWindow(provider);
	const name = zh ? provider?.name : provider?.nameEn || provider?.name;

	if (provider?.status === "signed-out")
		return { text: "—", detail: zh ? `${name}：未登录` : `${name}: signed out`, ok: false };
	if (provider?.status === "unsupported")
		return {
			text: "N/A",
			detail: zh ? `${name}：${provider?.hint || "暂不支持"}` : `${name}: ${provider?.hintEn || "unsupported"}`,
			ok: false,
		};
	if (provider?.status === "error")
		return {
			text: "!",
			detail: zh ? `${name}：查询失败（${provider?.error ?? ""}）` : `${name}: query failed (${provider?.error ?? ""})`,
			ok: false,
		};
	if (provider?.status === "expired")
		return { text: "≠", detail: zh ? `${name}：登录态已失效` : `${name}: login expired`, ok: false };
	if (provider?.status === "network")
		return {
			text: "⇅",
			detail: zh
				? `${name}：网络不可达（开代理/VPN 再刷新）`
				: `${name}: network unreachable (use proxy/VPN and refresh)`,
			ok: false,
		};
	if (tightest) {
		const pct = pctText(tightest.remaining);
		const label = zh ? tightest.window?.label : tightest.window?.labelEn || tightest.window?.label;
		return {
			text: `${pct}%`,
			detail: zh ? `${name} · ${label} 剩余 ${pct}%` : `${name} · ${label} left ${pct}%`,
			ok: true,
		};
	}
	const balance = provider?.balance;
	if (balance) {
		const text = String(balance.text ?? "");
		return { text, detail: zh ? `${name} 余额 ${text}` : `${name} balance ${text}`, ok: true };
	}

	const extras = Array.isArray(provider?.extra) ? provider.extra : [];
	if (extras.length) {
		const text = `●${extras.length}`;
		const names = extras
			.map((e) => (zh ? e?.label : e?.labelEn || e?.label))
			.filter(Boolean)
			.join(zh ? "、" : ", ")
			.slice(0, 80);
		return {
			text,
			detail: zh
				? `${name}：已配置 ${extras.length} 家（${names}）`
				: `${name}: ${extras.length} configured (${names})`,
			ok: true,
		};
	}
	return { text: "—", detail: zh ? `${name}：无额度数据` : `${name}: no quota data`, ok: false };
}

function findActive(snapshot, activeId) {
	const providers = Array.isArray(snapshot?.providers) ? snapshot.providers : [];
	return providers.find((p) => p?.id === activeId) ?? null;
}

export function formatBadge(snapshot, activeId, zh) {
	const active = findActive(snapshot, activeId);
	if (!active) return { label: "", badge: "" };
	return { label: providerShort(active.id), badge: describeProvider(active, zh).text };
}

export function formatHint(snapshot, activeId, zh) {
	const active = findActive(snapshot, activeId);
	if (!active) return "";
	const plan = active.plan ? (zh ? `（${active.plan}）` : ` (${active.plan})`) : "";
	const name = providerLabel(active.id, zh);
	const lines = [zh ? `📊 当前供应商：${name}${plan}` : `📊 Active provider: ${name}${plan}`];
	if (active.account) lines.push(active.account);

	const status = String(active.status ?? "");
	const windows = Array.isArray(active.windows) ? active.windows : [];
	if (status !== "ok") {

		lines.push(describeProvider(active, zh).detail);
	} else if (windows.length) {
		for (const win of windows) {
			const remaining = remainingOf(win);
			const label = (zh ? win.label : win.labelEn || win.label) || "";
			const pct = remaining === null ? (zh ? "未知" : "unknown") : `${pctText(remaining)}%`;
			lines.push(`${label} ${zh ? "剩余" : "left"} ${pct}`);
		}
	} else if (!active.balance && !(active.extra ?? []).length) {
		lines.push(zh ? "接口没有返回额度数据" : "No quota data returned");
	}
	if (active.balance) lines.push(`${zh ? "余额" : "Balance"} ${active.balance.text}`);
	for (const item of active.extra ?? []) {
		if (item?.label && item?.value) lines.push(`${zh ? item.label : item.labelEn || item.label}: ${item.value}`);
	}
	lines.push(zh ? "点击打开额度看板" : "Click to open the Quota Watch board");
	return lines.join("\n");
}

export function resolveActiveProvider(model, snapshot) {
	const fromModel = providerFromModel(model);
	if (!fromModel) return "";
	const has = (snapshot?.providers ?? []).some((p) => p?.id === fromModel);
	return has ? fromModel : "";
}
