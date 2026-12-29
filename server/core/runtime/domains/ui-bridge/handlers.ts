import { CoreEngineNotReadyError } from "../../contracts/core-engine-errors.js";
import type { ClockPort } from "../../contracts/ports.js";
import type {
	UiBridgeCallResult,
	UiBridgePort,
	UiDialogValue,
	UiPhoneCallRequest,
	UiPageCallRequest,
} from "../../contracts/ui-bridge.js";
import type { ServerMessage } from "../../../../../shared/protocol.js";
import { ENGINE_CATALOG } from "../../../../../shared/engine-catalog.js";
import { pick } from "../../i18n.js";
import { PendingCallTable } from "./pending-calls.js";
import { normalizePageCallTimeoutMs, normalizePhoneBridgeTimeoutMs } from "./timeout.js";

const PHONE_ABORTED = "手机操控已中止（phone aborted）。";
const PHONE_NO_CLIENT = "没有已连接的手机客户端（no phone connected）。请在手机上打开 pi，并确认无障碍服务已开启。";
const PHONE_FAILED = "手机操作失败（no error message）";
const PHONE_DISCONNECTED = "连接已断开，挂起中的手机操控已取消（connection closed）。";
const PHONE_CONVERSATION_CLOSED = "会话已关闭，手机操控已取消（conversation closed）。";

const phoneTimeout = (ms: number): string =>
	`${Math.round(ms / 1000)} 秒内没有收到手机响应（timeout ${ms}ms）。请确认 pi 手机端在前台且无障碍服务已开启。`;

export interface UiBridgeHandlersOptions {
	getLang?(): string;

	uiBridge?: () => UiBridgePort | undefined;

	emit(msg: ServerMessage): void;

	isClosed(): boolean;

	clock: ClockPort;

	isConversationAlive(conversationId: string): boolean;

	activeConversationId(): string | undefined;

	flushSnapshot(): void;
}

export interface UiBridgeHandlers {
	resolveDialog(id: number, value: UiDialogValue): void;
	handleTuiOverlayInput(id: number, data: string): void;
	handleTuiOverlayResize(id: number, cols: number, rows: number): void;
	handleTuiOverlayCancel(id: number): void;
	installPiAgent(): Promise<void>;
	pageCall(req: UiPageCallRequest, signal: { aborted?: boolean }, conversationId?: string): Promise<UiBridgeCallResult>;
	resolvePageCall(id: string, ok: boolean, result?: unknown, error?: string): void;
	resolvePhoneCall(id: string, ok: boolean, result?: unknown, error?: string): void;

	phoneCall(
		req: UiPhoneCallRequest,
		signal: { aborted?: boolean },
		conversationId?: string,
	): Promise<UiBridgeCallResult>;

	settleConversationCalls(conversationId: string, reason?: string): number;

	dispose(): void;
}

export function createUiBridgeHandlers(options: UiBridgeHandlersOptions): UiBridgeHandlers {
	const lang = () => options.getLang?.() ?? "zh";
	const pageClosed = () =>
		pick(
			lang(),
			"会话已关闭，页面调用已取消（conversation closed）。",
			"The conversation closed. The browser request was canceled.",
			"browser.page.closed",
		);
	const pageTimeout = (ms: number) =>
		pick(
			lang(),
			`${Math.round(ms / 1000)} 秒内没有收到浏览器响应（timeout ${ms}ms）。请确认 pi-web-ui 页面已打开且 page-picker 扩展已启用。`,
			`The browser did not respond within ${ms} ms. Check that Keel is open and page-picker is enabled.`,
			"browser.page.timeout",
			{ ms },
		);
	const pages = new PendingCallTable({ prefix: "p-", clock: options.clock, timeoutError: pageTimeout });
	const phones = new PendingCallTable({ prefix: "ph-", clock: options.clock, timeoutError: phoneTimeout });

	const port = (member: string): UiBridgePort => {
		const target = options.uiBridge?.();
		if (!target) throw new CoreEngineNotReadyError(`dispatch.${member}`);
		return target;
	};

	const ownerOf = (conversationId?: string): string | undefined => conversationId ?? options.activeConversationId();

	const alive = (conversationId: string | undefined): boolean =>
		conversationId === undefined || options.isConversationAlive(conversationId);

	const settleCall = (table: PendingCallTable, id: string, result: UiBridgeCallResult, ownerClosed: string): void => {
		const owner = table.conversationOf(id);
		if (owner !== undefined && !options.isConversationAlive(owner)) {
			table.settle(id, { ok: false, error: ownerClosed });
			return;
		}
		table.settle(id, result);
	};

	const installPiAgentWith = async (target: UiBridgePort): Promise<void> => {
		options.emit({
			type: "notice",
			level: "info",
			text: `正在安装 pi agent CLI（${ENGINE_CATALOG.pi.installCommand}）…`,
			textEn: `Installing pi agent CLI (${ENGINE_CATALOG.pi.installCommand})…`,
		});
		try {
			const result = await target.installCli();
			const output = result.output;
			if (result.ok) {
				options.emit({
					type: "notice",
					level: "info",
					text: "✅ pi agent CLI 安装完成。填入 API 密钥即可开始，或在终端运行 pi 完成登录。",
					textEn: "✅ pi agent CLI installed. Enter an API key to start, or run pi in a terminal to log in.",
				});
				options.emit({ type: "install_result", ok: true, detail: "" });
			} else {
				options.emit({
					type: "notice",
					level: "error",
					text: `pi agent 安装失败（${result.code ?? "timeout"}）：${output.slice(0, 400)}`,
					textEn: `pi agent install failed (${result.code ?? "timeout"}): ${output.slice(0, 400)}`,
				});
				options.emit({ type: "install_result", ok: false, detail: output.slice(0, 600) });
			}
		} catch (error) {
			const detail = error instanceof Error ? error.message : String(error);
			options.emit({
				type: "notice",
				level: "error",
				text: `pi agent 安装失败：${detail}`,
				textEn: `pi agent install failed: ${detail}`,
			});
			options.emit({ type: "install_result", ok: false, detail: detail.slice(0, 600) });
		}

		options.flushSnapshot();
	};

	return {
		resolveDialog(id: number, value: UiDialogValue): void {
			port("resolveDialog").dialogs.resolve(id, value);
		},

		handleTuiOverlayInput(id: number, data: string): void {
			port("handleTuiOverlayInput").overlays.input(id, data);
		},

		handleTuiOverlayResize(id: number, cols: number, rows: number): void {
			port("handleTuiOverlayResize").overlays.resize(id, cols, rows);
		},

		handleTuiOverlayCancel(id: number): void {
			port("handleTuiOverlayCancel").overlays.cancel(id);
		},

		installPiAgent(): Promise<void> {
			return installPiAgentWith(port("installPiAgent"));
		},

		pageCall(req: UiPageCallRequest, signal: { aborted?: boolean }, conversationId?: string) {
			if (signal?.aborted)
				return Promise.resolve<UiBridgeCallResult>({
					ok: false,
					error: pick(
						lang(),
						"页面调用已中止（browser_page aborted）。",
						"The browser request was canceled.",
						"browser.page.aborted",
					),
				});
			if (options.isClosed())
				return Promise.resolve<UiBridgeCallResult>({
					ok: false,
					error: pick(
						lang(),
						"没有已连接的 pi-web-ui 页面（no browser connected）。请打开 pi-web-ui 页面，并确认 page-picker 扩展已启用且已与该页面配对。",
						"No browser is connected. Open Keel and make sure page-picker is enabled and paired with the page.",
						"browser.page.noClient",
					),
				});
			const owner = ownerOf(conversationId);
			if (!alive(owner)) return Promise.resolve<UiBridgeCallResult>({ ok: false, error: pageClosed() });
			return new Promise<UiBridgeCallResult>((resolve) => {
				const timeoutMs = normalizePageCallTimeoutMs(req.timeoutMs);
				const id = pages.arm({ timeoutMs, ...(owner === undefined ? {} : { conversationId: owner }), resolve });
				options.emit({ type: "page_request", id, op: req.op, args: req.args, target: req.target, timeoutMs });
			});
		},

		resolvePageCall(id: string, ok: boolean, result?: unknown, error?: string): void {
			settleCall(
				pages,
				id,
				ok
					? { ok: true, result }
					: {
							ok: false,
							error:
								error?.trim() ||
								pick(
									lang(),
									"浏览器操作失败（no error message from the page）",
									"The browser action failed without an error message.",
									"browser.page.failed",
								),
						},
				pageClosed(),
			);
		},

		resolvePhoneCall(id: string, ok: boolean, result?: unknown, error?: string): void {
			settleCall(
				phones,
				id,
				ok ? { ok: true, result } : { ok: false, error: error?.trim() || PHONE_FAILED },
				PHONE_CONVERSATION_CLOSED,
			);
		},

		phoneCall(req: UiPhoneCallRequest, signal: { aborted?: boolean }, conversationId?: string) {
			if (signal?.aborted) return Promise.resolve<UiBridgeCallResult>({ ok: false, error: PHONE_ABORTED });
			if (options.isClosed()) return Promise.resolve<UiBridgeCallResult>({ ok: false, error: PHONE_NO_CLIENT });
			const owner = ownerOf(conversationId);
			if (!alive(owner)) return Promise.resolve<UiBridgeCallResult>({ ok: false, error: PHONE_CONVERSATION_CLOSED });
			return new Promise<UiBridgeCallResult>((resolve) => {
				const timeoutMs = normalizePhoneBridgeTimeoutMs(req.timeoutMs);
				const id = phones.arm({ timeoutMs, ...(owner === undefined ? {} : { conversationId: owner }), resolve });
				options.emit({ type: "phone_request", id, op: req.op, args: req.args, timeoutMs });
			});
		},

		settleConversationCalls(conversationId: string, reason?: string): number {
			const pageError =
				reason ??
				pick(
					lang(),
					"会话已重置或停止，挂起中的页面调用已取消。",
					"The conversation was reset or stopped. Pending browser requests were canceled.",
					"browser.page.reset",
				);
			const phoneError = reason ?? "会话已重置或停止，挂起中的手机操控已取消。";
			return (
				pages.settleForConversation(conversationId, pageError) +
				phones.settleForConversation(conversationId, phoneError)
			);
		},

		dispose(): void {
			pages.settleAll(
				pick(
					lang(),
					"连接已断开，挂起中的页面调用已取消（connection closed）。",
					"The connection closed. Pending browser requests were canceled.",
					"browser.page.disconnected",
				),
			);
			phones.settleAll(PHONE_DISCONNECTED);
			const target = options.uiBridge?.();

			if (!target) return;
			target.dialogs.cancelAll();
			target.overlays.cancelAll();
			target.dispose?.();
		},
	};
}
