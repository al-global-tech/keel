import type { Express } from "express";
import { VERSION } from "@earendil-works/pi-coding-agent";
import type { EngineId } from "../../../shared/protocol.js";
import { PROTOCOL_VERSION } from "../../../shared/protocol-version.js";
import { resolveWebBuild, webBuildHealth } from "../../../shared/web-build.js";
import type { BackgroundExecutorRegistry } from "../../background-executors.js";
import type { LaunchOrigin } from "../../core/runtime/launch-origin.js";
import { buildKernelInfo } from "../../kernel-identity.js";
import { sdkCopies } from "../../sdk-origin.js";
import { resolveConfigEnv } from "../../server-config.js";
import { storageIntegritySnapshot } from "../../versioned-doc.js";
import { webDistPath } from "../web-static/index.js";

export interface HealthDeps {
	app: Express;
	appVersion: () => string;
	packageRoot: () => string;
	origin: LaunchOrigin;
	kernelBoot: { startedAt: number; lockState: "held" | "disabled" };
	getCurrentDefaultEngine: () => EngineId;
	getBackgroundExecutors: () => BackgroundExecutorRegistry;
}

export function mountHealthRoute(deps: HealthDeps): void {
	const { app, appVersion, packageRoot, origin, kernelBoot, getCurrentDefaultEngine, getBackgroundExecutors } = deps;

	const kernelInfo = () =>
		buildKernelInfo({
			version: appVersion(),
			packageRoot: packageRoot(),
			protocol: PROTOCOL_VERSION,
			startedAt: kernelBoot.startedAt,
			now: Date.now(),
			supervisor: origin.supervisor,
			serviceName: origin.name ?? null,
			lock: kernelBoot.lockState,
		});

	app.get("/api/health", (_req, res) => {
		res.json({
			ok: true,
			piVersion: VERSION,
			piSdkCopies: sdkCopies(),
			engine: getCurrentDefaultEngine(),
			instanceName: resolveConfigEnv("instanceName", "KEEL_INSTANCE_NAME")?.trim() || undefined,
			faviconColor: resolveConfigEnv("faviconColor", "KEEL_FAVICON_COLOR")?.trim() || undefined,

			kernel: kernelInfo(),

			storage: storageIntegritySnapshot(),

			web: webBuildHealth(resolveWebBuild(webDistPath())),
			executors: getBackgroundExecutors().snapshotLive(),
			unhealthy: getBackgroundExecutors().unhealthy(),
		});
	});
}
