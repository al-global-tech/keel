/**
 * QQ 官方「扫码连接」绑定（Agent 接入）。
 *
 * 与手机 QQ →「连接机器人服务」→「扫码连接」是同一条官方链路：
 * 本地生成一个绑定 URL（`q.qq.com/qqbot/openclaw/connect.html?task_id=…`），
 * 手机 QQ 扫码后选择要绑定的机器人并确认，回调里直接给出该机器人的
 * AppID / AppSecret —— 等价于手填凭证，但少一步抄写。
 *
 * 协议实现只此一处：官方 `@tencent-connect/qqbot-connector`（腾讯自家 SDK，
 * `startQrConnect`）。本模块只负责「可选依赖 + 状态机 + 广播」，
 * 不自己拼签到接口、不缓存第二份绑定结论。
 *
 * 依赖按需安装（与 silk-wasm 同一机制，见 on-demand-dep.mjs）：该包 UNLICENSED，不随本仓库分发。
 */
import { importOnDemand } from "./on-demand-dep.mjs";

export const QR_CONNECT_DEP = "@tencent-connect/qqbot-connector@1.2.0";

const QR_FIRST_DISPLAY_TIMEOUT_MS = 20000;

function initialState() {
	return { status: "idle", url: "", appId: "", error: null, updatedAt: Date.now() };
}

export function createQrConnector({ host, onCredentials, load, log } = {}) {
	const logger = log || ((level, msg) => host?.log?.(level, msg));
	const loadSdk = load || (() => loadQrConnectSdk(host));
	let state = initialState();
	let stopFn = null;

	let settleFirst = null;

	function getState() {
		return { ...state };
	}

	function emit() {
		try {
			host?.broadcast?.({ type: "qr_connect_state", ...getState() });
		} catch (err) {
			logger("warn", `qq qr_connect broadcast 失败：${err?.message || err}`);
		}
	}

	function settle() {
		const fn = settleFirst;
		settleFirst = null;
		fn?.(getState());
	}

	function setState(patch) {
		state = { ...state, ...patch, updatedAt: Date.now() };
		emit();
		return getState();
	}

	function clearTimer() {
		if (stopFn) {
			try {
				stopFn();
			} catch {}
		}
		stopFn = null;
	}

	async function start({ source = "pi-web-ui" } = {}) {
		if (state.status === "starting" || state.status === "waiting") return getState();
		clearTimer();
		setState({ ...initialState(), status: "starting" });

		const first = new Promise((resolve) => {
			settleFirst = resolve;
		});

		let sdk;
		try {
			sdk = await loadSdk();
			if (typeof sdk?.startQrConnect !== "function") throw new Error("连接器 SDK 未导出 startQrConnect");
		} catch (err) {
			const message = `扫码组件加载失败：${err?.message || err}`;
			logger("warn", message);
			setState({ status: "failed", error: message });
			settle();
			return getState();
		}

		try {
			stopFn = sdk.startQrConnect(
				{
					onQrDisplayed(url) {
						if (state.status === "success") return;
						setState({ status: "waiting", url: String(url ?? ""), error: null });
						settle();
					},
					onQrExpired() {
						if (state.status === "success") return;

						setState({ status: "expired", url: "", error: null });
					},
					onSuccess(creds) {
						void finish(creds);
					},
					onFailure(err) {
						const message = String(err?.message || err || "扫码连接失败");
						logger("warn", `qq qr_connect 失败：${message}`);
						setState({ status: "failed", error: message });
						settle();
					},
				},
				{ displayQrCodeToConsole: false, source },
			);
		} catch (err) {
			const message = `扫码启动失败：${err?.message || err}`;
			logger("warn", message);
			setState({ status: "failed", error: message });
			settle();
			return getState();
		}

		const timeout = new Promise((resolve) => {
			const timer = setTimeout(() => resolve(getState()), QR_FIRST_DISPLAY_TIMEOUT_MS);
			timer.unref?.();
		});
		return Promise.race([first, timeout]);
	}

	async function finish(creds) {
		clearTimer();
		const list = Array.isArray(creds) ? creds.filter((c) => c?.appId && c?.appSecret) : [];
		if (!list.length) {
			setState({ status: "failed", url: "", error: "扫码成功但未取到 AppID / AppSecret" });
			settle();
			return;
		}
		try {
			const applied = await onCredentials?.(list);
			setState({ status: "success", url: "", appId: String(applied?.appId || list[0].appId), error: null });
			logger("info", `QQ 扫码绑定成功：AppID ${list[0].appId}`);
		} catch (err) {
			const message = `扫码成功但写入配置失败：${err?.message || err}`;
			logger("warn", message);
			setState({ status: "failed", url: "", error: message });
		}
		settle();
	}

	function cancel({ error = null } = {}) {
		clearTimer();

		if (state.status === "success") return getState();
		setState({ ...initialState(), error });
		settle();
		return getState();
	}

	function dispose() {
		clearTimer();
		settleFirst = null;
	}

	return { start, cancel, dispose, getState, isBusy: () => state.status === "starting" || state.status === "waiting" };
}

async function loadQrConnectSdk(host) {
	if (typeof host?.ensureDeps !== "function") {
		throw new Error("当前宿主不支持按需安装依赖（host.ensureDeps 缺失），请升级 pi-web-ui");
	}
	const mod = await importOnDemand(host, "@tencent-connect/qqbot-connector", QR_CONNECT_DEP);
	if (!mod) throw new Error(`组件安装失败：${QR_CONNECT_DEP}（请检查网络或手动安装）`);
	return mod;
}
