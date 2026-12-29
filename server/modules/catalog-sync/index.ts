import { join } from "node:path";
import { syncPluginCatalog, type CatalogSyncDeps, type CatalogSyncOptions } from "../../plugin-catalog-sync.js";
import { syncThemeCatalog } from "../../theme-catalog.js";

const OFFICIAL_PLUGIN_CATALOG_URL = "https://xing-shuyin.github.io/pi-web-ui-plugins/catalog.json";

export interface CatalogSyncWiring {
	dataDir: string;

	pluginCatalogUrlEnv: string | undefined;

	pluginInstallEnv: string | undefined;
	pluginMgr: {
		customCatalogPath: string;
		communityCatalogPath: string;
		pushCatalog(): void | Promise<void>;
	};
	installer: CatalogSyncDeps["installer"];

	afterInstall: () => void | Promise<void>;
	themeCatalogUrl: string;
	themeCatalogPath: string;
	themeCatalogDisabled: boolean;
}

export function startCatalogSync(w: CatalogSyncWiring): void {
	const catalogUrl = w.pluginCatalogUrlEnv === undefined ? OFFICIAL_PLUGIN_CATALOG_URL : w.pluginCatalogUrlEnv.trim();
	const catalogDisabled = !catalogUrl || /^(0|off|false|no)$/i.test(catalogUrl);
	const autoInstall = /^(1|true|yes)$/i.test(w.pluginInstallEnv ?? "");

	if (!catalogDisabled) {
		void syncPluginCatalog(catalogUrl, { install: autoInstall } satisfies CatalogSyncOptions, {
			customCatalogPath: w.pluginMgr.customCatalogPath,
			communityCatalogPath: w.pluginMgr.communityCatalogPath,
			pluginsDir: join(w.dataDir, "plugins"),
			installer: w.installer,
			afterWrite: async () => (autoInstall ? await w.afterInstall() : await w.pluginMgr.pushCatalog()),
		}).then((r) => {
			if (!r.ok) {
				console.warn(`[catalog] 插件目录预同步失败（不阻断启动）: ${r.error}`);
				return;
			}
			if (autoInstall) {
				const bad = (r.installed ?? []).filter((i) => !i.ok);
				console.log(
					`[catalog] 插件目录预同步完成：安装 ${(r.installed ?? []).length - bad.length} 成功 / ${bad.length} 失败` +
						(bad.length ? `：${bad.map((i) => `${i.id}(${i.error ?? "?"})`).join("；")}` : ""),
				);
			} else {
				console.log(`[catalog] 插件市场列表预同步完成（共 ${(r.entries ?? []).length} 个条目，按需安装）`);
			}
		});
	}

	if (!w.themeCatalogDisabled) {
		void syncThemeCatalog(w.themeCatalogUrl, w.themeCatalogPath).then((r) => {
			if (!r.ok) {
				console.warn(`[theme-catalog] 社区主题目录预同步失败（不阻断启动）: ${r.error}`);
				return;
			}
			console.log(`[theme-catalog] 社区主题目录预同步完成（共 ${(r.entries ?? []).length} 个条目，按需安装）`);
		});
	}
}
