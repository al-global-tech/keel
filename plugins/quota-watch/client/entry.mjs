import { hostApi } from "@pi-web-ui/plugin-sdk/client";
import { createQuotaCard } from "./card.mjs";
import { createSummaryStore } from "./store.mjs";
import { ensureStyles } from "./styles.mjs";

const KEY = "__piQuotaWatch";
const FOOTER_KEY = "quota-watch";
const PLUGIN_ID = "quota-watch";

const IDLE_POLL_MS = 60_000;
const ACTIVE_POLL_MS = 15_000;

const api = hostApi();
const API = resolveApiBase(import.meta.url);

const store = createSummaryStore({ apiBase: API, idleMs: IDLE_POLL_MS, activeMs: ACTIVE_POLL_MS });

const renderCard = createQuotaCard({ apiBase: API, store });

globalThis[KEY]?.destroyAll?.();

let disposed = false;

let lastPushed = "";

function resolveApiBase(importMetaUrl) {
	const base = String(importMetaUrl);
	const idx = base.indexOf("/plugins/");
	const root = idx >= 0 ? base.slice(0, idx) : base.replace(/\/[^/]*$/, "");
	return `${root}/plugins-api/${PLUGIN_ID}`;
}

function pushFooter(data) {
	if (disposed) return;
	const footer = data?.footer;
	if (!footer?.text) {
		if (lastPushed !== "") {
			lastPushed = "";
			api?.setFooterStatus?.(FOOTER_KEY, null);
		}
		return;
	}
	const text = String(footer.text);
	const tip = String(footer.tip ?? footer.text);
	const key = `${text}\u0000${tip}`;
	if (key === lastPushed) return;
	lastPushed = key;
	api?.setFooterStatus?.(FOOTER_KEY, {
		text,
		tip,
		pluginId: PLUGIN_ID,
		content: { render: renderCard },
	});
}

const unsubscribe = store.subscribe(pushFooter);

function startPolling() {
	if (disposed) return;
	store.start();
	window.addEventListener("focus", onFocus);
	document.addEventListener("visibilitychange", onVisibility);
}

function onFocus() {

	void store.refresh(false).catch(() => {});
}

function onVisibility() {
	if (document.visibilityState === "visible") onFocus();
}

function destroyAll() {
	if (disposed) return;
	disposed = true;
	unsubscribe();
	store.stop();
	lastPushed = "";
	window.removeEventListener("focus", onFocus);
	document.removeEventListener("visibilitychange", onVisibility);
	api?.setFooterStatus?.(FOOTER_KEY, null);
}

globalThis[KEY] = { destroyAll };

ensureStyles();
startPolling();

export default {
	dispose() {
		destroyAll();
	},
};
