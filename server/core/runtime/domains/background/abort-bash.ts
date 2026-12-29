import type { ServerMessage } from "../../../../../shared/protocol.js";
import type { BashKills } from "./bash-kills.js";

export const ABORT_BASH_NOTE =
	"（系统：用户手动停止了刚才的 bash 命令——命令被中止，终止前已输出的内容在对应工具结果里。请据此继续，不要重跑被中止的命令，除非确实必要。）";

export interface AbortBashDeps {

	emit(msg: ServerMessage): void;
	flushSnapshot(): void;

	activeConversationId(): string | undefined;

	deliverNote(conversationId: string, text: string): Promise<void>;
}

export async function abortBashCommand(kills: BashKills, deps: AbortBashDeps, conversationId?: string): Promise<void> {

	const target = conversationId ?? deps.activeConversationId();
	if (kills.abort(target) === 0) {
		deps.emit({
			type: "notice",
			level: "info",
			text: "当前没有正在运行的 bash 命令",
			textEn: "No bash command is running",
		});
		deps.flushSnapshot();
		return;
	}
	deps.emit({
		type: "notice",
		level: "info",
		text: "已停止 bash 命令（对话继续）",
		textEn: "Bash command stopped (conversation continues)",
	});
	if (target) {
		try {
			await deps.deliverNote(target, ABORT_BASH_NOTE);
		} catch {

		}
	}
	deps.flushSnapshot();
}
