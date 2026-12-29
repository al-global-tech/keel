import compression from "compression";
import { existsSync, readFileSync } from "node:fs";
import { join, sep } from "node:path";
import express, { type Express, type Response } from "express";
import { classifyKernelInstall, describeKernelInstall } from "../../kernel-identity.js";
import { getAppVersion, getPkgRoot } from "../../pkg-info.js";
import {
	describeWebBuild,
	resolveWebBuild,
	WEB_BUILD_REPAIR_COMMAND,
	WEB_BUILD_RETRY_SECONDS,
	webBuildDiagnosticHtml,
} from "../../../shared/web-build.js";

export const RESTART_CHILD_ENV = "KEEL_RESTART_CHILD";

const pkgRoot = getPkgRoot();
const webDist = join(pkgRoot, "web", "dist");

export function webDistPath(): string {
	return webDist;
}

let buildIdCache: string | null = null;

export function webBuildId(): string {
	if (buildIdCache === null) {
		try {
			const html = readFileSync(join(webDist, "index.html"), "utf8");
			buildIdCache =
				html.match(/<meta\s+name="pi-web-build-id"\s+content="([^"]+)"/)?.[1] ??
				html.match(/(?:\/|\.\/)assets\/index-([A-Za-z0-9_-]+)\.js/)?.[1] ??
				"";
		} catch {
			buildIdCache = "";
		}
	}
	return buildIdCache;
}

function sendWebBuildDiagnostic(res: Response, build: ReturnType<typeof resolveWebBuild>): void {
	if (res.headersSent) return;
	res.status(503);
	res.setHeader("Cache-Control", "no-store");
	res.setHeader("Retry-After", String(WEB_BUILD_RETRY_SECONDS));
	res.type("html").send(
		webBuildDiagnosticHtml(build, {
			version: getAppVersion(),
			installKind: describeKernelInstall(classifyKernelInstall(pkgRoot)),
		}),
	);
}

export function mountWebStatic(app: Express, opts: { dataDir: string }): void {
	function readDevNoCacheSetting(): boolean | undefined {
		try {
			const raw = readFileSync(join(opts.dataDir, "client-state.json"), "utf8");
			const all = JSON.parse(raw) as Record<string, { settings?: { devNoCache?: unknown } }>;
			const v = all["__settings__"]?.settings?.devNoCache;
			return typeof v === "boolean" ? v : undefined;
		} catch {
			return undefined;
		}
	}

	const WEB_BUILD_AT_BOOT = resolveWebBuild(webDist);
	if (!WEB_BUILD_AT_BOOT.ok) {
		console.error(`✖ ${describeWebBuild(WEB_BUILD_AT_BOOT)}：这份安装不完整，浏览器界面打不开。`);
		console.error(`  修复：${WEB_BUILD_REPAIR_COMMAND}（装好后重启内核）。API / 手机 / 设备中心不受影响。`);

		if (process.env[RESTART_CHILD_ENV]) process.exit(1);
	}
	if (WEB_BUILD_AT_BOOT.ok) app.use(compression());
	app.use(
		express.static(webDist, {
			setHeaders(res, filePath) {
				if (filePath.includes(`${sep}assets${sep}`)) {

					res.setHeader("Cache-Control", "no-cache");
				}
			},
		}),
	);
	app.use((req, res, next) => {
		const p = req.path;
		if (
			p.startsWith("/assets/") ||
			p.startsWith("/icons/") ||
			p === "/favicon.svg" ||
			p === "/icon.ico" ||
			p === "/manifest.webmanifest"
		) {
			res.status(404).end();
			return;
		}
		next();
	});
	app.get(/^\/(?!api\/|ws).*/, (_req, res) => {

		const build = resolveWebBuild(webDist);
		if (!build.ok) {
			sendWebBuildDiagnostic(res, build);
			return;
		}
		const devCache = process.env.KEEL_DEV_CACHE;
		const fromSource = existsSync(join(pkgRoot, ".git"));
		const envDefault = devCache !== undefined ? devCache !== "0" : fromSource;
		const stored = readDevNoCacheSetting();
		const noStore = stored ?? envDefault;
		res.setHeader("Cache-Control", noStore ? "no-store" : "public, max-age=0");
		res.sendFile(build.entry, { dotfiles: "allow" }, (err) => {
			if (!err) return;

			const late = resolveWebBuild(webDist);
			if (!late.ok) {
				sendWebBuildDiagnostic(res, late);
				return;
			}
			console.error(`[web] 首页读取失败：${err.message}`);
			if (res.headersSent) return;
			res.status(500).type("text").send("页面读取失败：请查看内核日志并重启内核。");
		});
	});
}
