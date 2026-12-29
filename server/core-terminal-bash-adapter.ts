import type { TerminalBashFactory } from "./core/runtime/contracts/terminal-bash.js";
import { makeTerminalBashTool, stripAnsi, type TerminalManager } from "./terminals.js";

export interface TerminalBashSettings {
	terminalBash?: boolean;
	terminalBashIdleMs?: number;
	terminalBashMaxForegroundMs?: number;
}

const CMD_PREVIEW_MAX = 120;

const NOTIFY_TAIL_BYTES = 4000;

export function terminalBashDoneNote(
	info: { terminalId: string; command: string; exitCode: number | null },
	tail: string,
): string {
	const exitText = info.exitCode === null ? "终端已关闭/命令被中断" : `退出码 ${info.exitCode}`;
	const command = info.command.length > CMD_PREVIEW_MAX ? `${info.command.slice(0, CMD_PREVIEW_MAX)}…` : info.command;
	return (
		`（系统：你之前在终端 ${info.terminalId} 后台运行的命令已结束（${exitText}）：${command}\n` +
		`最后输出：\n${tail.trim() || "（无输出）"}）`
	);
}

export function createCoreTerminalBash(options: {
	getSettings(clientId: string): TerminalBashSettings | undefined;
}): TerminalBashFactory {

	return ({ clientId, conversationId, cwd, manager, kills, lang, deliverNote }) => {
		const settings = options.getSettings(clientId);
		if (!settings?.terminalBash) return undefined;
		const terminals = manager as TerminalManager | undefined;
		if (!terminals) return undefined;
		try {
			return makeTerminalBashTool(terminals, {
				cwd,
				defaultPersist: () => false,
				idleMs: () => Math.max(0, Math.floor(options.getSettings(clientId)?.terminalBashIdleMs ?? 0) || 0),
				maxForegroundMs: () =>
					Math.max(0, Math.floor(options.getSettings(clientId)?.terminalBashMaxForegroundMs ?? 0) || 0),
				kills,
				notifyBackgroundDone: (info) => {

					let tail = "";
					try {
						const end = terminals.endCursor(info.terminalId);
						if (end !== null)
							tail = stripAnsi(terminals.read(info.terminalId, Math.max(0, end - NOTIFY_TAIL_BYTES))?.data ?? "");
					} catch {}
					void deliverNote(conversationId, terminalBashDoneNote(info, tail), {
						customType: "terminal-bash-done",
						details: { terminalId: info.terminalId, command: info.command, exitCode: info.exitCode },
						triggerTurn: true,
					}).catch(() => {});
				},
				lang,
			});
		} catch {
			return undefined;
		}
	};
}
