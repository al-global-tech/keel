import { createPluginI18n } from "@pi-web-ui/plugin-sdk/client";

export const DICT = {
	zh: {
		timeout: "识别超时。请检查网络后重试，首次使用需要下载字库。",
		failed: "识别失败：{message}",
		engineLoadFailed: "OCR 引擎加载失败，请检查网络后重试。",
		readFailed: "图片读取或识别失败。远程图片需允许跨域访问，可先保存为本地附件后重试。",
	},
	"zh-TW": {
		timeout: "辨識超時。請檢查網路後重試，首次使用需要下載字庫。",
		failed: "辨識失敗：{message}",
		engineLoadFailed: "OCR 引擎載入失敗，請檢查網路後重試。",
		readFailed: "圖片讀取或辨識失敗。遠端圖片需允許跨域存取，可先儲存為本機附件後重試。",
	},
	en: {
		timeout: "OCR timed out. Check your connection; first use downloads language data.",
		failed: "OCR failed: {message}",
		engineLoadFailed: "Failed to load the OCR engine. Check your connection and retry.",
		readFailed:
			"Unable to read the image. Remote images require CORS access; save and attach the image locally to retry.",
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
