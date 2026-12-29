import type { BrowserKernelState, KernelInstallKind } from "../browser/contracts.js";
import type { ServiceInstallState } from "./kernel-env.js";
import { compareKernelCompat, describeKernelCompat } from "./kernel-compat.js";
import { KERNEL_SERVICE_FIRST, SHELL_CAPABILITY_VERSION } from "./runtime-config.js";

export { describeKernelState, formatUptime } from "../browser/kernel-view.js";

export interface HealthProbeBody {
	ok?: unknown;
	piVersion?: unknown;
	kernel?: {
		mode?: unknown;
		supervisor?: unknown;
		serviceName?: unknown;
		version?: unknown;
		installKind?: unknown;
		uptimeMs?: unknown;
		minShell?: unknown;
		protocol?: unknown;
		lock?: unknown;
	};

	web?: { ok?: unknown; missing?: unknown };
}

export interface KernelProbeResult {
	reachable: boolean;
	version?: string;
	installKind?: KernelInstallKind;
	supervisor?: string | null;
	serviceName?: string | null;
	uptimeMs?: number;

	minShell?: number;

	protocol?: number;

	error?: string;

	webBuild?: "ok" | "missing";
}

export type FetchLike = (
	url: string,
	init?: { signal?: AbortSignal },
) => Promise<{
	ok: boolean;
	status?: number;
	json: () => Promise<unknown>;
}>;

export const KERNEL_PROBE_TIMEOUT_MS = 1500;

function normalizeBaseUrl(url: string): string {
	const trimmed = url.trim();
	try {

		return new URL(trimmed).origin;
	} catch {
		return trimmed.replace(/\/+$/, "");
	}
}

function isInstallKind(value: unknown): value is KernelInstallKind {
	return value === "global-npm" || value === "packaged" || value === "source";
}

export async function probeKernel(
	url: string,
	options: { timeoutMs?: number; fetchImpl?: FetchLike } = {},
): Promise<KernelProbeResult> {
	const base = normalizeBaseUrl(url);
	if (!base) return { reachable: false, error: "未配置内核地址" };
	const fetchImpl: FetchLike = options.fetchImpl ?? ((target, init) => fetch(target, init));
	const controller = new AbortController();
	const timer = setTimeout(() => controller.abort(), options.timeoutMs ?? KERNEL_PROBE_TIMEOUT_MS);
	try {
		const response = await fetchImpl(`${base}/api/health`, { signal: controller.signal });
		if (!response.ok) return { reachable: false, error: `HTTP ${response.status ?? "错误"}` };
		const body = (await response.json()) as HealthProbeBody;
		if (body?.ok !== true) return { reachable: false, error: "响应不是 pi-web-ui 内核" };
		const kernel = (body.kernel ?? {}) as NonNullable<HealthProbeBody["kernel"]>;
		return {
			reachable: true,
			version: typeof kernel.version === "string" ? kernel.version : undefined,
			installKind: isInstallKind(kernel.installKind) ? kernel.installKind : undefined,
			supervisor: typeof kernel.supervisor === "string" ? kernel.supervisor : null,
			serviceName: typeof kernel.serviceName === "string" ? kernel.serviceName : null,
			uptimeMs: typeof kernel.uptimeMs === "number" ? kernel.uptimeMs : undefined,
			minShell: typeof kernel.minShell === "number" ? kernel.minShell : undefined,
			protocol: typeof kernel.protocol === "number" ? kernel.protocol : undefined,

			...(typeof body.web?.ok === "boolean" ? { webBuild: body.web.ok ? "ok" : "missing" } : {}),
		};
	} catch (error) {
		const message = (error as Error)?.name === "AbortError" ? "探测超时" : ((error as Error)?.message ?? "连接失败");
		return { reachable: false, error: message };
	} finally {
		clearTimeout(timer);
	}
}

export type KernelMode = "external" | "local";

export function isSameKernel(a: string, b: string): boolean {
	return normalizeBaseUrl(a) === normalizeBaseUrl(b);
}

export interface KernelDecision {
	mode: KernelMode;

	reason: "external-reachable" | "no-external-configured" | "external-unreachable";
}

export function decideKernelMode(input: {
	externalUrl?: string | null;
	probe: KernelProbeResult | null;
}): KernelDecision {
	const configured = (input.externalUrl ?? "").trim();
	if (!configured) return { mode: "local", reason: "no-external-configured" };
	if (input.probe?.reachable) return { mode: "external", reason: "external-reachable" };
	return { mode: "local", reason: "external-unreachable" };
}

export function resolveKernelServiceFirst(input: { packaged: boolean; env?: NodeJS.ProcessEnv }): boolean {
	const raw = (input.env ?? process.env).PI_DESKTOP_KERNEL_SERVICE_FIRST?.trim().toLowerCase();
	if (raw === "0" || raw === "false" || raw === "no") return false;
	if (raw === "1" || raw === "true" || raw === "yes") return true;
	return input.packaged && KERNEL_SERVICE_FIRST;
}

export interface KernelBootFacts {

	configuredUrl: string | null;
	configuredProbe: KernelProbeResult | null;

	adoptedUrl: string | null;

	defaultPortUrl: string | null;
	serviceFirst: boolean;
	platform: NodeJS.Platform;
	serviceInstalled: ServiceInstallState;

	globalKernelAvailable: boolean;
	node: { found: boolean; ok: boolean };

	ephemeralKernelAvailable: boolean;
}

export type KernelBootPlan =
	| { kind: "connect"; url: string; reason: "configured" | "adopted" | "default-port" }
	| { kind: "provision-service"; action: "start" | "install"; reason: "service-installed" | "global-kernel" }
	| { kind: "install-kernel" }
	| { kind: "install-node"; reason: "node-missing" | "node-too-old" }
	| { kind: "ephemeral-kernel"; reason: "policy-off" | "needs-terminal" | "prerequisite-missing" };

export function planKernelBoot(facts: KernelBootFacts): KernelBootPlan {
	const decision = decideKernelMode({ externalUrl: facts.configuredUrl ?? "", probe: facts.configuredProbe });
	if (decision.mode === "external" && facts.configuredUrl)
		return { kind: "connect", url: facts.configuredUrl, reason: "configured" };
	if (facts.adoptedUrl) return { kind: "connect", url: facts.adoptedUrl, reason: "adopted" };
	if (facts.defaultPortUrl) return { kind: "connect", url: facts.defaultPortUrl, reason: "default-port" };

	if (!facts.serviceFirst) return { kind: "ephemeral-kernel", reason: "policy-off" };

	if (facts.platform === "linux") return { kind: "ephemeral-kernel", reason: "needs-terminal" };

	const fallback = (): KernelBootPlan => {
		if (facts.globalKernelAvailable || facts.ephemeralKernelAvailable)
			return { kind: "ephemeral-kernel", reason: "prerequisite-missing" };
		if (!facts.node.found) return { kind: "install-node", reason: "node-missing" };
		if (!facts.node.ok) return { kind: "install-node", reason: "node-too-old" };
		return { kind: "install-kernel" };
	};
	if (!facts.globalKernelAvailable || !facts.node.ok) return fallback();

	const installed = facts.serviceInstalled === "installed";
	return {
		kind: "provision-service",
		action: installed ? "start" : "install",
		reason: installed ? "service-installed" : "global-kernel",
	};
}

export function toKernelState(input: {
	decision: KernelDecision;
	url: string;
	probe: KernelProbeResult | null;
}): BrowserKernelState {
	const { decision, url, probe } = input;

	const verdict = probe?.reachable
		? compareKernelCompat({
				kernelProtocol: probe.protocol,
				kernelMinShell: probe.minShell,
				shellCapability: SHELL_CAPABILITY_VERSION,
			})
		: null;
	const compat = verdict ? { kind: verdict.kind, message: describeKernelCompat(verdict) } : null;
	return {
		mode: decision.mode,
		reason: decision.reason,
		url,
		reachable: probe?.reachable === true,
		...(probe?.version ? { version: probe.version } : {}),
		...(probe?.installKind ? { installKind: probe.installKind } : {}),
		supervisor: probe?.supervisor ?? null,
		...(probe?.serviceName ? { serviceName: probe.serviceName } : {}),
		...(typeof probe?.uptimeMs === "number" ? { uptimeMs: probe.uptimeMs } : {}),
		...(typeof probe?.minShell === "number" ? { minShell: probe.minShell } : {}),
		...(typeof probe?.protocol === "number" ? { protocol: probe.protocol } : {}),
		...(probe?.webBuild ? { webBuild: probe.webBuild } : {}),
		...(compat ? { compat } : {}),
		...(probe?.error ? { error: probe.error } : {}),
	};
}
