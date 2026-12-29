import type { BrowserKernelState, KernelEnvironmentView } from "./contracts.js";

export function formatUptime(ms: number): string {
	const totalMinutes = Math.floor(ms / 60_000);
	if (totalMinutes < 1) return "不到 1 分钟";
	if (totalMinutes < 60) return `${totalMinutes} 分钟`;
	const hours = Math.floor(totalMinutes / 60);
	if (hours < 24) return `${hours} 小时 ${totalMinutes % 60} 分钟`;
	return `${Math.floor(hours / 24)} 天 ${hours % 24} 小时`;
}

export function describeKernelState(state: BrowserKernelState): string {
	const parts: string[] = [];
	if (state.version) parts.push(`v${state.version}`);
	if (state.installKind === "global-npm") parts.push("全局 npm 包");
	else if (state.installKind === "packaged") parts.push("桌面安装包内置");
	else if (state.installKind === "source") parts.push("源码");
	if (!state.reachable) parts.push("未连接");
	else if (state.supervisor) parts.push(`${state.supervisor} 托管`);
	else parts.push("独立进程");
	if (state.reachable && typeof state.uptimeMs === "number" && state.uptimeMs > 0)
		parts.push(`已运行 ${formatUptime(state.uptimeMs)}`);
	return parts.join(" · ");
}

export function kernelPersistenceHint(state: BrowserKernelState): string {
	if (!state.reachable) return state.error ? `内核未连通：${state.error}` : "内核未连通";
	if (state.mode === "external" && state.supervisor)
		return "已由系统托管：关掉本窗口与浏览器，定时任务与渠道仍继续运行。";
	if (state.mode === "external")
		return "连的是外部内核：关掉本窗口不影响它，但请确认它自己常驻（重启请到它所在的机器上执行）。";
	return "当前内核随本窗口退出而停止：定时任务与 QQ 等渠道会一起停。";
}

export const SHELL_CAPABILITY = 1;

export const KERNEL_LINUX_INSTALL_COMMAND = "pi-web-ui server install";

export interface KernelActions {
	install: { kind: "enabled" | "hidden" | "terminal"; command?: string };
	restart: { kind: "enabled" | "hidden" };

	warning?: "min-shell-above";
}

export function kernelActions(input: {
	state: BrowserKernelState | null;
	platform: string;
	shellCapability: number;
}): KernelActions {
	const { state, platform, shellCapability } = input;
	const warning =
		state && typeof state.minShell === "number" && state.minShell > shellCapability ? "min-shell-above" : undefined;
	let install: KernelActions["install"] = { kind: "hidden" };
	if (state) {

		const supervised = state.mode === "external" && Boolean(state.supervisor);
		if (supervised) install = { kind: "hidden" };
		else if (platform === "linux") install = { kind: "terminal", command: KERNEL_LINUX_INSTALL_COMMAND };
		else if (platform === "darwin" || platform === "win32") install = { kind: "enabled" };
	}

	const canRestart = Boolean(state) && (state!.mode === "local" || Boolean(state!.supervisor));
	return { install, restart: { kind: canRestart ? "enabled" : "hidden" }, ...(warning ? { warning } : {}) };
}

export function describeKernelEnvironment(env: KernelEnvironmentView | null): string {
	if (!env) return "";
	const parts: string[] = [];
	parts.push(env.node.ok ? `node v${env.node.version}` : "未检测到可用 node");
	const g = env.global;
	if (!g.installed) parts.push("未装全局包");
	else if (g.canUpgrade && g.latest && g.version) parts.push(`全局包 v${g.version} → v${g.latest}`);
	else parts.push(`全局包 v${g.version ?? "?"}`);
	parts.push(
		env.service.state === "installed"
			? "服务配置：已安装"
			: env.service.state === "absent"
				? "服务配置：未安装"
				: "服务配置：未知",
	);
	return parts.join(" · ");
}

export function kernelEnvironmentActions(env: KernelEnvironmentView | null): {
	upgrade: boolean;
	installNode: boolean;
} {
	if (!env) return { upgrade: false, installNode: false };
	return { upgrade: env.global.canUpgrade, installNode: !env.node.ok && env.nodeInstall.canRun };
}

export function shouldOfferKernelUpgrade(
	env: KernelEnvironmentView | null,
	state: { compat?: { kind: string } } | null,
): boolean {
	const compat = state?.compat?.kind;
	if (compat === "upgrade-kernel" || compat === "unknown-kernel") return true;
	return kernelEnvironmentActions(env).upgrade;
}
