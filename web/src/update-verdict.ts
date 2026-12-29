import type { DesktopRuntimeUpdaterState, DesktopUpdaterState } from "./desktop-updater";
import type { MessageKey } from "./i18n/catalog";
import type { UpdateAllItem } from "./use-chat";

export type UpdateTone = "ok" | "warn" | "err" | "muted";

export type UpdateAxisState =
	| "idle"
	| "checking"
	| "available"
	| "downloading"
	| "ready"
	| "applying"
	| "latest"
	| "error"
	| "manual"
	| "bundled"
	| "disabled";

export type UpdateAxisId = "shell" | "runtime" | "webui";

export interface UpdateAxis {
	id: UpdateAxisId;

	labelKey: MessageKey;

	noteKey: MessageKey;
	current: string | null;
	target: string | null;
	state: UpdateAxisState;
	tone: UpdateTone;
	percent: number;
	transferred: number;
	total: number;
	bytesPerSecond: number;

	errorCode: string | null;
	error: string | null;
	checkedAt: number | null;

	action: UpdateAxisAction | null;

	packageName: string | null;

	skipped?: boolean;
}

export type UpdateAxisAction =
	| "check"
	| "check-runtime"
	| "download"
	| "download-runtime"
	| "cancel"
	| "cancel-runtime"
	| "install"
	| "install-runtime"
	| "manual"
	| "npm";

export interface UpdateCenter {

	tone: UpdateTone;
	titleKey: MessageKey;
	titleVars?: Record<string, string | number>;
	subKey: MessageKey;
	subVars?: Record<string, string | number>;

	primary: {
		key: MessageKey;
		vars?: Record<string, string | number>;
		action: UpdateAxisAction;
		axisId?: UpdateAxisId;
	} | null;

	axes: UpdateAxis[];

	components: UpdateComponent[];

	pendingCount: number;

	hasPending: boolean;
}

export interface UpdateCenterInput {

	inDesktopShell: boolean;

	desktop: DesktopUpdaterState | null;

	desktopActionError?: string | null;

	update: { current: string; latest: string | null; upToDate: boolean; error?: string } | null;

	updatesAll: UpdateAllItem[] | null;

	updatesSdk: { running: string; bundledInUse: boolean; newerInstalled: string | null } | null;
}

export const PI_CORE_PACKAGE = "@earendil-works/pi-coding-agent";

const NON_COMPONENT_KINDS = new Set<UpdateAllItem["kind"]>(["webui"]);

export function isComponentItem(item: UpdateAllItem): boolean {
	return !NON_COMPONENT_KINDS.has(item.kind);
}

export function componentActionable(item: UpdateAllItem): boolean {
	return !item.error && !item.upToDate && Boolean(item.latest);
}

export interface UpdateHint {
	key: MessageKey;
	vars?: Record<string, string | number>;
}

export type UpdateComponentButton = "npm" | "install-global";

export interface UpdateComponent {
	item: UpdateAllItem;

	hints: UpdateHint[];

	button: UpdateComponentButton | null;
}

function axisTone(state: UpdateAxisState): UpdateTone {
	switch (state) {
		case "available":
		case "downloading":
		case "ready":
		case "applying":
			return "warn";
		case "error":
			return "err";
		case "manual":
		case "bundled":
		case "disabled":
		case "idle":
		case "checking":
			return "muted";
		default:
			return "ok";
	}
}

function shellAxis(desktop: DesktopUpdaterState | null): UpdateAxis | null {
	if (!desktop) return null;
	const base: Omit<UpdateAxis, "state" | "tone" | "action"> = {
		id: "shell",
		labelKey: "updatesAxisShell",
		noteKey: "updatesAxisShellNote",
		current: desktop.currentVersion || null,
		target: desktop.targetVersion,
		percent: desktop.percent,
		transferred: desktop.transferred,
		total: desktop.total,
		bytesPerSecond: desktop.bytesPerSecond,
		errorCode: desktop.errorCode,
		error: desktop.error,
		checkedAt: desktop.checkedAt,
		packageName: null,
	};

	if (desktop.mode === "manual") {
		const state: UpdateAxisState = "manual";
		return { ...base, target: desktop.targetVersion, state, tone: axisTone(state), action: "manual" };
	}
	switch (desktop.phase) {
		case "checking":
			return { ...base, state: "checking", tone: axisTone("checking"), action: null };
		case "available": {
			const skipped = desktop.targetVersion !== null && desktop.targetVersion === desktop.skippedVersion;
			return {
				...base,
				state: "available",
				tone: axisTone("available"),

				action: skipped ? "check" : "download",
				skipped,
			};
		}
		case "downloading":
			return { ...base, state: "downloading", tone: axisTone("downloading"), action: "cancel" };
		case "downloaded":
			return { ...base, state: "ready", tone: axisTone("ready"), action: "install" };
		case "up-to-date":
			return { ...base, target: null, state: "latest", tone: axisTone("latest"), action: "check" };
		case "error":
			return { ...base, state: "error", tone: axisTone("error"), action: "check" };
		default:
			return { ...base, state: "idle", tone: axisTone("idle"), action: "check" };
	}
}

function runtimeAxis(runtime: DesktopRuntimeUpdaterState | undefined, input: UpdateCenterInput): UpdateAxis | null {
	if (!runtime) return null;
	const base: Omit<UpdateAxis, "state" | "tone" | "action"> = {
		id: "runtime",
		labelKey: "updateDesktopRuntimeTitle",
		noteKey: "updatesAxisRuntimeNote",
		current: runtime.currentVersion,
		target: runtime.targetVersion,
		percent: runtime.percent,
		transferred: runtime.transferred,
		total: runtime.total,
		bytesPerSecond: 0,
		errorCode: runtime.errorCode,
		error: runtime.error,
		checkedAt: runtime.checkedAt,
		packageName: null,
	};
	if (!runtime.enabled) {

		const globalPkg = webuiAxis(input);
		if (globalPkg) {
			return {
				...globalPkg,
				id: "runtime",
				labelKey: "updateDesktopRuntimeTitle",
			};
		}
		return { ...base, target: null, state: "bundled", tone: axisTone("bundled"), action: null };
	}
	switch (runtime.phase) {
		case "checking":
			return { ...base, state: "checking", tone: axisTone("checking"), action: null };
		case "available":
			return { ...base, state: "available", tone: axisTone("available"), action: "download-runtime" };
		case "downloading":
			return { ...base, state: "downloading", tone: axisTone("downloading"), action: "cancel-runtime" };
		case "staged":
			return { ...base, state: "ready", tone: axisTone("ready"), action: "install-runtime" };
		case "applying":
			return { ...base, state: "applying", tone: axisTone("applying"), action: null };
		case "done":
		case "up-to-date":
			return { ...base, target: null, state: "latest", tone: axisTone("latest"), action: "check-runtime" };
		case "error":
			return { ...base, state: "error", tone: axisTone("error"), action: "check-runtime" };
		case "disabled":
			return { ...base, target: null, state: "disabled", tone: axisTone("disabled"), action: null };
		default:
			return { ...base, target: null, state: "idle", tone: axisTone("idle"), action: "check-runtime" };
	}
}

function webuiAxis(input: UpdateCenterInput): UpdateAxis | null {
	const update = input.update;
	const item = input.updatesAll?.find((entry) => entry.kind === "webui");
	const current = update?.current ?? item?.current ?? null;
	if (!current) return null;
	const base: Omit<UpdateAxis, "state" | "tone" | "action"> = {
		id: "webui",
		labelKey: "updatesAxisWebui",
		noteKey: "updatesAxisWebuiNote",
		current,
		target: update?.latest ?? item?.latest ?? null,
		percent: 0,
		transferred: 0,
		total: 0,
		bytesPerSecond: 0,
		errorCode: null,
		error: update?.error ?? item?.error ?? null,
		checkedAt: null,

		packageName: item?.name ?? "keel-agent",
	};
	if (base.error) return { ...base, state: "error", tone: axisTone("error"), action: "check" };
	if (update === null && !item) return { ...base, state: "checking", tone: axisTone("checking"), action: null };
	if (update && !update.upToDate && update.latest) {
		return { ...base, state: "available", tone: axisTone("available"), action: "npm" };
	}
	return { ...base, target: null, state: "latest", tone: axisTone("latest"), action: "check" };
}

function piCoreHints(item: UpdateAllItem | null, sdk: UpdateCenterInput["updatesSdk"]): UpdateHint[] {
	const hints: UpdateHint[] = [];
	if (item?.error) hints.push({ key: "piCoreUndetected" });
	if (!sdk) return hints;
	if (sdk.newerInstalled != null) {
		hints.push({ key: "piCoreSplitRun", vars: { running: sdk.running } });
		hints.push({ key: "piSdkSplitNote", vars: { running: sdk.running, installed: sdk.newerInstalled } });
	}

	if (sdk.bundledInUse && (!item || !item.upToDate)) {
		hints.push({ key: "piSdkBundledNote", vars: { running: sdk.running } });
	}
	return hints;
}

function componentRows(input: UpdateCenterInput): UpdateComponent[] {

	if (input.updatesAll === null) return [];
	const rows: UpdateComponent[] = [];
	let piCoreSeen = false;
	for (const item of input.updatesAll) {
		if (!isComponentItem(item)) continue;
		if (item.kind !== "pi-core") {
			rows.push({ item, hints: [], button: componentActionable(item) ? "npm" : null });
			continue;
		}
		piCoreSeen = true;
		rows.push({ item, hints: piCoreHints(item, input.updatesSdk), button: componentActionable(item) ? "npm" : null });
	}

	const sdk = input.updatesSdk;
	if (!piCoreSeen && sdk?.bundledInUse) {
		rows.push({
			item: { name: PI_CORE_PACKAGE, kind: "pi-core", current: sdk.running, latest: null, upToDate: true },
			hints: [{ key: "piSdkBundledNote", vars: { running: sdk.running } }],
			button: "install-global",
		});
	}
	return rows;
}

export function resolveUpdateCenter(input: UpdateCenterInput): UpdateCenter {
	const axes: UpdateAxis[] = [];
	const shell = input.inDesktopShell ? shellAxis(input.desktop) : null;
	if (shell) axes.push(shell);
	if (input.inDesktopShell) {
		const runtime = runtimeAxis(input.desktop?.runtime, input);
		if (runtime) axes.push(runtime);
	} else {
		const webui = webuiAxis(input);
		if (webui) axes.push(webui);
	}
	const components = componentRows(input);
	const componentPending = components.filter((row) => row.button === "npm").length;

	const axisPending = axes.filter(
		(axis) =>
			!axis.skipped &&
			(axis.state === "available" ||
				axis.state === "downloading" ||
				axis.state === "ready" ||
				axis.state === "applying"),
	).length;
	const pendingCount = axisPending + componentPending;

	const main = axes[0] ?? null;
	const mainError = main?.state === "error";
	const manual = main?.state === "manual";

	let tone: UpdateTone = "ok";
	let titleKey: MessageKey = "updatesVerdictLatest";
	let subKey: MessageKey = "updatesVerdictLatestSub";
	let titleVars: Record<string, string | number> | undefined;
	let subVars: Record<string, string | number> | undefined = { n: axes.length + components.length };
	let primary: UpdateCenter["primary"] = null;

	if (manual) {
		tone = "muted";
		titleKey = "updatesVerdictManual";
		subKey = componentPending > 0 ? "updatesVerdictManualComponentsSub" : "updatesVerdictManualSub";
		primary =
			componentPending > 0
				? { key: "updatesActionUpdateComponents", action: "npm" }
				: { key: "updateDesktopManual", action: "manual" };
	} else if (mainError) {
		tone = "err";
		titleKey = "updatesVerdictError";
		subKey = "updatesVerdictErrorSub";
		primary = { key: "updateDesktopRetry", action: "check" };
	} else if (axes.some((axis) => axis.state === "downloading" || axis.state === "applying")) {

		tone = "warn";
		const busy = axes.find((axis) => axis.state === "downloading" || axis.state === "applying")!;
		titleKey = "updatesVerdictWorking";
		titleVars = { percent: busy.percent };
		subKey = "updatesVerdictWorkingSub";
		primary = { key: "cancel", action: busy.action ?? "cancel", axisId: busy.id };
	} else if (pendingCount > 0) {
		tone = "warn";
		titleKey = "updatesVerdictAvailable";
		titleVars = { n: pendingCount };
		subKey = input.inDesktopShell ? "updatesVerdictAvailableSubShell" : "updatesVerdictAvailableSubWeb";
		subVars = input.inDesktopShell ? undefined : { n: componentPending };

		const first =
			axes.find(
				(axis) =>
					!axis.skipped &&
					(axis.state === "available" ||
						axis.state === "ready" ||
						axis.state === "downloading" ||
						axis.state === "applying"),
			) ?? null;
		primary = first
			? {
					key:
						first.action === "install"
							? "updateDesktopInstall"
							: first.action === "install-runtime"
								? "updatesActionInstallRuntime"
								: first.action === "npm"
									? "updateBtn"
									: first.action === "download-runtime" || first.action === "download"
										? "updateBtn"
										: first.action === "cancel" || first.action === "cancel-runtime"
											? "cancel"
											: "updateBtn",
					action: first.action as UpdateAxisAction,
					axisId: first.id,
				}
			: componentPending > 0
				? { key: "updatesActionUpdateComponents", action: "npm" }
				: null;
	} else if (axes.some((axis) => axis.state === "checking")) {
		tone = "muted";
		titleKey = "updatesVerdictChecking";
		subKey = "updatesVerdictCheckingSub";
	}

	return {
		tone,
		titleKey,
		titleVars,
		subKey,
		subVars,
		primary,
		axes,
		components,
		pendingCount,
		hasPending: pendingCount > 0,
	};
}
