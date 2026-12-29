import type { KernelInstallKind, KernelPublicInfo, ServiceSupervisor } from "../shared/protocol.js";

export function classifyKernelInstall(packageRoot: string): KernelInstallKind {
	const normalized = packageRoot.replace(/\\/g, "/").replace(/\/+$/, "");
	if (/app\.asar(\.unpacked)?(\/|$)/.test(normalized)) return "packaged";
	if (/(^|\/)node_modules\/(?:keel|keel-agent|pi-web-ui)$/.test(normalized)) return "global-npm";
	return "source";
}

export interface KernelInfoInput {
	version: string;
	packageRoot: string;

	protocol: number;
	startedAt: number;
	now: number;
	supervisor: ServiceSupervisor | null;
	serviceName: string | null;
	lock: "held" | "disabled";
}

export const KERNEL_MIN_SHELL = 1;

export function buildKernelInfo(input: KernelInfoInput): KernelPublicInfo {
	return {
		mode: input.supervisor ? "service" : "standalone",
		supervisor: input.supervisor,
		serviceName: input.serviceName,
		version: input.version,
		installKind: classifyKernelInstall(input.packageRoot),
		startedAt: input.startedAt,
		uptimeMs: Math.max(0, Math.floor(input.now - input.startedAt)),
		protocol: input.protocol,
		minShell: KERNEL_MIN_SHELL,
		lock: input.lock,
	};
}

export function describeKernelInstall(kind: KernelInstallKind): string {
	switch (kind) {
		case "global-npm":
			return "全局 npm 包";
		case "packaged":
			return "桌面安装包内置";
		default:
			return "源码";
	}
}
