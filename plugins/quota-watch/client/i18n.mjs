import { createPluginI18n } from "@pi-web-ui/plugin-sdk/client";

export const DICT = {
	zh: {

		title: "额度看板",
		refresh: "刷新",
		never: "尚未加载",
		loading: "读取中…",
		failed: "读取失败",
		unknown: "未知",
		resetDone: "已重置",
		balance: "余额",
		noWindows: "没有额度窗口",
		noSource: "当前模型没有对应的额度来源",
		signedOut: "未登录 / 未配置",
		empty: "该账号没有返回额度",
		stale: "数值来自上次成功读取",
		lowBalance: "余额偏低，建议充值后再跑长任务",

		"auto.everySeconds": "每 {seconds} 秒自动刷新",
		"auto.everyMinute": "每分钟自动刷新",
		"auto.everyMinutes": "每 {minutes} 分钟自动刷新",

		justNow: "刚刚",
		secondsAgo: "{n} 秒前",
		minutesAgo: "{n} 分钟前",
		hoursAgo: "{n} 小时前",
		aging: "陈旧",

		"countdown.days": "{days} 天后重置",
		"countdown.daysHours": "{days} 天 {hours} 小时后重置",
		"countdown.hours": "{hours} 小时后重置",
		"countdown.hoursMins": "{hours} 小时 {mins} 分后重置",
		"countdown.minutes": "{mins} 分钟后重置",
	},
	"zh-TW": {

		title: "額度看板",
		refresh: "重新整理",
		never: "尚未載入",
		loading: "讀取中…",
		failed: "讀取失敗",
		unknown: "未知",
		resetDone: "已重置",
		balance: "餘額",
		noWindows: "沒有額度視窗",
		noSource: "當前模型沒有對應的額度來源",
		signedOut: "未登入 / 未配置",
		empty: "該賬號沒有返回額度",
		stale: "數值來自上次成功讀取",
		lowBalance: "餘額偏低，建議充值後再跑長任務",

		"auto.everySeconds": "每 {seconds} 秒自動重新整理",
		"auto.everyMinute": "每分鐘自動重新整理",
		"auto.everyMinutes": "每 {minutes} 分鐘自動重新整理",

		justNow: "剛剛",
		secondsAgo: "{n} 秒前",
		minutesAgo: "{n} 分鐘前",
		hoursAgo: "{n} 小時前",
		aging: "陳舊",

		"countdown.days": "{days} 天后重置",
		"countdown.daysHours": "{days} 天 {hours} 小時後重置",
		"countdown.hours": "{hours} 小時後重置",
		"countdown.hoursMins": "{hours} 小時 {mins} 分後重置",
		"countdown.minutes": "{mins} 分鐘後重置",
	},
	en: {

		title: "Quota Watch",
		refresh: "Refresh",
		never: "not loaded yet",
		loading: "Loading…",
		failed: "Failed to load",
		unknown: "unknown",
		resetDone: "reset",
		balance: "Balance",
		noWindows: "no quota window",
		noSource: "No quota source for the active model",
		signedOut: "signed out / not configured",
		empty: "this account returned no quota",
		stale: "showing the last successful read",
		lowBalance: "Balance is low — top up before long runs",

		"auto.everySeconds": "refreshes every {seconds}s",
		"auto.everyMinute": "refreshes every minute",
		"auto.everyMinutes": "refreshes every {minutes} min",

		justNow: "just now",
		secondsAgo: "{n}s ago",
		minutesAgo: "{n}m ago",
		hoursAgo: "{n}h ago",
		aging: "stale",

		"countdown.days": "resets in {days}d",
		"countdown.daysHours": "resets in {days}d {hours}h",
		"countdown.hours": "resets in {hours}h",
		"countdown.hoursMins": "resets in {hours}h {mins}m",
		"countdown.minutes": "resets in {mins}m",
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
