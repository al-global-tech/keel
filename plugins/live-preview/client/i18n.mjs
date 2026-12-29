import { createPluginI18n } from "@pi-web-ui/plugin-sdk/client";

export const DICT = {
	zh: {
		openBlocked: "新标签页被浏览器拦截，请手动点击结果中的链接打开。",
	},
	"zh-TW": {
		openBlocked: "新分頁被瀏覽器攔截，請手動點擊結果中的連結開啟。",
	},
	en: {
		openBlocked: "The new tab was blocked by the browser — click the link in the result to open it manually.",
	},
};

export function detectLang() {
	return createPluginI18n(DICT).locale;
}

export function makeT(lang) {
	return (key, params) => {
		const current = typeof lang === "function" ? lang() : lang;
		return createPluginI18n(DICT, { locale: current }).t(key, params);
	};
}
