import { homedir } from "node:os";
import { formatBadge, formatHint, providerFromContext, providerFromModel, resolveActiveProvider } from "./badge.mjs";
import { collectActive, isBalanceSource, toText } from "./providers/index.mjs";

const CACHE_DEFAULT_MINUTES = 5;

const BALANCE_TTL_MS = 60_000;
const SUMMARY_PATH = "/summary";

const REFRESH_CRON = "* * * * *";

function cacheMinutes(settings) {
	const raw = Number(settings?.refreshMinutes);
	if (!Number.isFinite(raw) || raw <= 0) return CACHE_DEFAULT_MINUTES;
	return Math.min(120, Math.max(1, raw));
}

function modelOf(snap) {
	const record =  (snap);
	if (!record || typeof record !== "object") return "";
	return String(record.model ?? record.modelId ?? "");
}

function engineOf(snap) {
	const record =  (snap);
	if (!record || typeof record !== "object") return "";
	return String(record.engine ?? "");
}

function emptySnapshot() {
	return { providers: [], updatedAt: new Date().toISOString() };
}

export default {
	activate(host) {
		const state = {

			snapshot: null,
			cachedAt: 0,

			cachedId: "",

			lastGood: null,

			inflight: null,
			model: "",
			engine: "",
		};

		const settings = () => host.getSettings?.() ?? {};
		const isZh = () => {
			try {
				const lang = (host.getSettings?.() ?? {}).lang ?? process.env.LANG ?? "";
				return /^zh/i.test(String(lang)) || !lang;
			} catch {
				return true;
			}
		};

		const readContext = () => {
			try {
				const conv = host.getActiveConversation?.();
				return { model: modelOf(conv), engine: engineOf(conv) };
			} catch {
				return { model: "", engine: "" };
			}
		};

		const activeId = () => {
			if (!state.model && !state.engine) {
				const ctx = readContext();
				state.model = ctx.model;
				state.engine = ctx.engine;
			}
			return providerFromContext(state.model, state.engine);
		};

		const ttlMsFor = (id) => (isBalanceSource(id) ? BALANCE_TTL_MS : cacheMinutes(settings()) * 60_000);

		function withLastGood(snapshot, id) {
			const provider = Array.isArray(snapshot?.providers) ? snapshot.providers[0] : null;
			if (!provider) return snapshot;
			const healthy = provider.status === "ok" || provider.status === "empty" || provider.status === "signed-out";
			if (healthy) {
				state.lastGood = { id, at: String(snapshot.updatedAt ?? ""), provider };
				return snapshot;
			}
			const good = state.lastGood && state.lastGood.id === id ? state.lastGood : null;
			if (!good) return snapshot;
			const carried = {
				...provider,
				plan: provider.plan || good.provider.plan,
				account: provider.account || good.provider.account,
				balance: provider.balance ?? good.provider.balance ?? null,
				windows: provider.windows?.length ? provider.windows : (good.provider.windows ?? []),
				extra: provider.extra?.length ? provider.extra : (good.provider.extra ?? []),
				stale: true,
				staleSince: good.at,
			};
			return { ...snapshot, providers: [carried] };
		}

		function load(force = false) {
			const id = activeId();
			if (!id) return Promise.resolve(emptySnapshot());
			const ttl = ttlMsFor(id);
			if (!force && state.snapshot && state.cachedId === id && Date.now() - state.cachedAt < ttl) {
				return Promise.resolve(state.snapshot);
			}
			if (state.inflight && state.inflight.id === id) return state.inflight.promise;
			const promise = collectActive({ host, settings: settings(), home: homedir(), id })
				.then((snapshot) => {
					const merged = withLastGood(snapshot, id);
					state.snapshot = merged;
					state.cachedId = id;
					state.cachedAt = Date.now();
					return merged;
				})
				.finally(() => {
					if (state.inflight?.promise === promise) state.inflight = null;
				});
			state.inflight = { id, promise };
			return promise;
		}

		function footerPayload(snapshot, id) {
			const zh = isZh();
			const { label, badge } = formatBadge(snapshot, id, zh);
			return { text: `${label} ${badge}`.trim(), tip: formatHint(snapshot, id, zh) };
		}

		function refresh(force) {
			return load(force).catch((error) => {
				host.log?.("warn", "[quota-watch] 刷新失败：", error instanceof Error ? error.message : String(error));
			});
		}

		function buildPayload(snapshot) {
			const activeProvider =
				resolveActiveProvider(state.model, snapshot) || providerFromContext(state.model, state.engine);
			const updatedAt = String(snapshot?.updatedAt ?? "");
			const parsed = Date.parse(updatedAt);
			const ttlMs = activeProvider ? ttlMsFor(activeProvider) : BALANCE_TTL_MS;
			return {
				ok: true,
				...snapshot,
				activeProvider,
				activeModel: state.model,
				updatedAt,
				staleMs: Number.isFinite(parsed) ? Math.max(0, Date.now() - parsed) : 0,
				ttlMs,
				refreshSeconds: Math.round(ttlMs / 1000),
				lastGoodAt: state.lastGood?.id === activeProvider ? state.lastGood.at : "",
				footer: footerPayload(snapshot, activeProvider),
			};
		}

		const offRoute = host.route("GET", SUMMARY_PATH, (req, res) => {
			const force = String(req?.query?.force ?? "") === "1";
			void load(force)
				.then((snapshot) => {

					res.json(buildPayload(snapshot));
				})
				.catch((error) => {
					host.log?.("error", "[quota-watch] 采集失败：", error instanceof Error ? error.message : String(error));
					res.status(502).json({ ok: false, error: error instanceof Error ? error.message : String(error) });
				});
		});

		const offModel =
			host.onClientModelChanged?.((snap) => {
				const model = modelOf(snap);
				const engine = engineOf(snap);
				if (!model && !engine) return;
				const before = activeId();
				if (model) state.model = model;
				if (engine) state.engine = engine;
				void refresh(providerFromContext(state.model, state.engine) !== before);
			}) ?? (() => {});

		const offConversation =
			host.onConversationChanged?.(() => {

				const before = providerFromContext(state.model, state.engine);
				const ctx = readContext();
				if (ctx.model) state.model = ctx.model;
				if (ctx.engine) state.engine = ctx.engine;
				if (providerFromContext(state.model, state.engine) !== before) void refresh(true);
			}) ?? (() => {});

		const offSettings = host.onSettingsChanged?.(() => {
			state.snapshot = null;
			state.cachedAt = 0;
			state.cachedId = "";
			void refresh(true);
		});

		const offCron = host.schedule?.(REFRESH_CRON, () => void refresh(false)) ?? (() => {});

		const offTool = host.registerAgentTool?.({
			name: "quota_status",
			label: "订阅额度",
			description:
				"Report the remaining quota of the provider serving the user's current model (Claude Code, " +
				"Codex, DeepSeek, OpenCode or Antigravity/agy): per-window remaining percentage, reset time and account balance, " +
				"read from local CLI logins. Only that one provider is queried — other subscriptions on this machine are " +
				"intentionally ignored. Use it before starting long autonomous runs or when the user asks how much quota is left.",
			promptSnippet: "check the remaining quota of the current model's provider",
			promptGuidelines: [
				"Call action=status when the user asks about remaining quota, rate limits or reset times",
				"Do not echo credentials or account emails back unless the user explicitly asks for the account",
				"A window showing 100% remaining is unspent, not an error; a status of signed-out means that platform is simply not logged in",
				"Only the provider behind the current model is covered; say so if the user asks about other subscriptions",
			],
			parameters: {
				type: "object",
				properties: {
					action: { type: "string", enum: ["status"], description: "Only 'status' is supported." },
					refresh: { type: "boolean", description: "Bypass the cache and query the vendor again." },
				},
				required: ["action"],
			},
			async execute(_toolCallId, params) {
				const force = params && typeof params === "object" ? params.refresh === true : false;
				const snapshot = await load(force);
				return toText(snapshot);
			},
		});

		const ctx = readContext();
		state.model = ctx.model;
		state.engine = ctx.engine;
		void refresh(false);
		host.log?.("info", "[quota-watch] 额度看板已激活（只查当前供应商，底栏走宿主内置槽 host:quota）");

		return () => {
			offRoute?.();
			offModel?.();
			offConversation?.();
			offSettings?.();
			offCron?.();
			offTool?.();
		};
	},
};
