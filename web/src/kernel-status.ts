export type KernelTone = "supervised" | "standalone" | "unknown";

export type KernelUptime =
	| { unit: "minutes"; minutes: number }
	| { unit: "hours"; hours: number; minutes: number }
	| { unit: "days"; days: number; hours: number }
	| null;

export interface KernelStatusModel {
	tone: KernelTone;
	version?: string;

	supervisor?: string;
	serviceName?: string;
	uptimeMs?: number;

	installKind?: string;

	minShell?: number;
}

interface HealthLike {
	kernel?: {
		mode?: unknown;
		supervisor?: unknown;
		serviceName?: unknown;
		version?: unknown;
		installKind?: unknown;
		uptimeMs?: unknown;
		minShell?: unknown;
	};
}

export function parseKernelStatus(body: unknown): KernelStatusModel {
	const health = body as HealthLike | null | undefined;
	const kernel = health?.kernel;
	if (!kernel || typeof kernel !== "object") return { tone: "unknown" };
	const supervisor = typeof kernel.supervisor === "string" && kernel.supervisor ? kernel.supervisor : undefined;
	return {
		tone: supervisor ? "supervised" : kernel.mode === "standalone" ? "standalone" : "unknown",
		...(typeof kernel.version === "string" ? { version: kernel.version } : {}),
		...(supervisor ? { supervisor } : {}),
		...(typeof kernel.serviceName === "string" && kernel.serviceName ? { serviceName: kernel.serviceName } : {}),
		...(typeof kernel.uptimeMs === "number" ? { uptimeMs: kernel.uptimeMs } : {}),
		...(typeof kernel.installKind === "string" ? { installKind: kernel.installKind } : {}),
		...(typeof kernel.minShell === "number" ? { minShell: kernel.minShell } : {}),
	};
}

export function splitKernelUptime(ms: number | undefined): KernelUptime {
	if (typeof ms !== "number" || ms <= 0) return null;
	const totalMinutes = Math.floor(ms / 60_000);
	if (totalMinutes < 1) return { unit: "minutes", minutes: 0 };
	if (totalMinutes < 60) return { unit: "minutes", minutes: totalMinutes };
	const hours = Math.floor(totalMinutes / 60);
	if (hours < 24) return { unit: "hours", hours, minutes: totalMinutes % 60 };
	return { unit: "days", days: Math.floor(hours / 24), hours: hours % 24 };
}
