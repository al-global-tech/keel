import { DESKTOP_EXPECTED_PROTOCOL, DESKTOP_KERNEL_MIN_SHELL } from "./protocol-expectation.js";

export type KernelCompatVerdict =

	| { kind: "ok" }

	| { kind: "upgrade-kernel"; kernelProtocol: number; shellProtocol: number }

	| { kind: "upgrade-shell"; kernelMinShell: number; shellCapability: number }

	| { kind: "unknown-kernel"; detail: string };

export interface KernelCompatInput {

	kernelProtocol: number | undefined;

	kernelMinShell: number | undefined;

	shellProtocol?: number;

	shellCapability: number;
}

export function compareKernelCompat(input: KernelCompatInput): KernelCompatVerdict {
	const shellProtocol = input.shellProtocol ?? DESKTOP_EXPECTED_PROTOCOL;
	if (typeof input.kernelMinShell === "number" && input.kernelMinShell > input.shellCapability) {
		return { kind: "upgrade-shell", kernelMinShell: input.kernelMinShell, shellCapability: input.shellCapability };
	}
	if (typeof input.kernelProtocol !== "number" || !Number.isFinite(input.kernelProtocol)) {
		return { kind: "unknown-kernel", detail: "内核没有上报协议版本（大概率是旧版全局包）" };
	}
	if (input.kernelProtocol < shellProtocol) {
		return { kind: "upgrade-kernel", kernelProtocol: input.kernelProtocol, shellProtocol };
	}
	return { kind: "ok" };
}

export function expectedKernelMinShell(): number | null {
	return DESKTOP_KERNEL_MIN_SHELL;
}

export function describeKernelCompat(verdict: KernelCompatVerdict): string {
	switch (verdict.kind) {
		case "ok":
			return "";
		case "upgrade-kernel":
			return `内核协议 v${verdict.kernelProtocol} 低于本壳基线 v${verdict.shellProtocol}：请升级全局包（npm i -g keel-agent@latest）`;
		case "upgrade-shell":
			return `内核要求桌面应用能力 ≥${verdict.kernelMinShell}（本壳 ${verdict.shellCapability}）：请先更新桌面应用`;
		case "unknown-kernel":
			return `${verdict.detail}：请升级全局包（npm i -g keel-agent@latest）`;
	}
}
