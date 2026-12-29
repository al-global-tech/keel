import { isLoopbackHost } from "./host-guard.js";

export interface StartupBannerParams {
	port: number;
	host: string;

	tokenSource?: string | null;
	cwd: string;
	sessionDir: string;
	version: string;
	sdkNote?: string | null;

	kernelNote?: string | null;
}

export function buildMainUrl(port: number, host: string): string {
	const urlHost = isLoopbackHost(host) || host === "0.0.0.0" ? "localhost" : host;
	return `http://${urlHost}:${port}`;
}

export function formatStartupBannerLines(params: StartupBannerParams): string[] {
	const mainUrl = buildMainUrl(params.port, params.host);
	const lines = [
		"",
		"  ⚡ keel — web chat for the pi coding agent",
		`    ${mainUrl}`,
		`    workspace   : ${params.cwd}`,
		`    session dir : ${params.sessionDir}`,
		`    pi SDK      : v${params.version}`,
	];
	if (params.sdkNote) {
		lines.push(`    pi SDK note : ${params.sdkNote}`);
	}
	lines.push(`    bind        : ${params.host}:${params.port}`);
	if (params.kernelNote) {
		lines.push(`    kernel      : ${params.kernelNote}`);
	}
	if (params.tokenSource?.trim()) {
		lines.push(`    token       : ${params.tokenSource.trim()}`);
	}
	lines.push(`    setup       : http://127.0.0.1:${params.port}/setup （仅本机：配 token/监听/白名单）`);
	return lines;
}
