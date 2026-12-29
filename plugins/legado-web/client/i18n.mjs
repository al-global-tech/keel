import { createPluginI18n } from "@pi-web-ui/plugin-sdk/client";

export const DICT = {
	zh: {

		hostUnsupportedCopied:
			"当前宿主不支持自动开对话（pi-web-ui 版本较旧）。\n给 AI 的正文已复制到剪贴板，粘贴到对话框即可。",
		hostUnsupported: "当前宿主不支持自动开对话（pi-web-ui 版本较旧）。",
		hostNotConnected: "还没连上 pi-web-ui 服务（或连接未就绪），稍后重试。",
	},
	"zh-TW": {

		hostUnsupportedCopied:
			"當前宿主不支援自動開對話（pi-web-ui 版本較舊）。\n給 AI 的正文已複製到剪貼簿，貼上到對話方塊即可。",
		hostUnsupported: "當前宿主不支援自動開對話（pi-web-ui 版本較舊）。",
		hostNotConnected: "還沒連上 pi-web-ui 服務（或連線未就緒），稍後重試。",
	},
	en: {

		hostUnsupportedCopied:
			"This host cannot start a chat automatically (pi-web-ui is too old).\nThe prompt for the AI has been copied to the clipboard — paste it into the chat box.",
		hostUnsupported: "This host cannot start a chat automatically (pi-web-ui is too old).",
		hostNotConnected: "Not connected to the pi-web-ui service yet (or the connection is not ready). Try again shortly.",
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
