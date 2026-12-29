import { describe, expect, it } from "vitest";
import type { AgentCapabilities, AgentEventSink } from "./driver-base.js";
import { MockAgentDriver } from "./drivers/mock-driver.js";
import { startRealSeat } from "../testing/real-env/index.js";

/**
 * 真机测试 A 档（进程内真实席位）：**没有轮中注入通道的引擎**（`steer: false`，如 agy / codex / dsh）
 * 在工具执行期按 Enter 发第二条消息时的落点、文案与真实执行时机（#1268）。
 *
 * 用真 `UniversalAgentService` / `UniversalSession` 跑，不是 mock 掉队列逻辑：
 * 断言的是**服务端出帧**（`foldServerState` 折叠后的 `queue`）与**提示文案**，
 * 以及「工具结束、整轮收口之后这条才真被取出执行」。
 */

/** 能力位与 agy / codex / dsh 一致（`steer: false`），并且能把一个工具**挂在半空**直到用例放行。 */
class HoldToolDriver extends MockAgentDriver {
	readonly capabilities: AgentCapabilities = { ...new MockAgentDriver(".").capabilities, supportsSteering: false };
	private release!: () => void;
	private started!: () => void;
	private readonly releaseP = new Promise<void>((r) => (this.release = r));
	private readonly startedP = new Promise<void>((r) => (this.started = r));
	/** 等到工具真的开始执行（回合已进入「工具在飞」窗口）。 */
	waitToolStarted = (): Promise<void> => this.startedP;
	/** 放行工具，回合随后收口。 */
	finishTool = (): void => this.release();

	override async sendPrompt(prompt: string, _attachments: unknown, sink: AgentEventSink): Promise<void> {
		if (prompt.includes("HOLD_TOOL")) {
			sink.onToolStart("call_hold", "bash", { command: "sleep 30" });
			this.started();
			await this.releaseP; // 工具一直在飞：回合不收口
			sink.onToolEnd("call_hold", { output: "held tool done" });
		}
		sink.onTextDelta(`reply: ${prompt}`);
		sink.onTurnComplete({ usage: { inputTokens: 1, outputTokens: 1 }, contextTokens: 10, model: "fake-model" });
	}
}

const userTexts = (messages: readonly { role: string; content: unknown }[] | undefined): string[] =>
	(messages ?? []).filter((m) => m.role === "user").map((m) => JSON.stringify(m.content));

describe("真机 A 档：通用引擎（steer: false）工具执行期再发一条消息", () => {
	it("落 followUpQueue（不是 steering）、文案说「排队」、且真等工具结束+回合收口才执行", async () => {
		const drivers: HoldToolDriver[] = [];
		const seat = await startRealSeat({
			driverFactory: (cwd) => {
				const driver = new HoldToolDriver(cwd);
				drivers.push(driver);
				return driver;
			},
		});
		try {
			expect(seat.session.getCapabilities?.().steer).toBe(false);

			const firstTurn = seat.session.prompt("HOLD_TOOL 先跑一个长工具");
			const driver = drivers[drivers.length - 1]!;
			await driver.waitToolStarted();
			await seat.waitFor(() => seat.state()?.isStreaming === true, { label: "回合进入流式" });

			await seat.session.submitPrompt!({ text: "第二条消息", queue: false, clientId: "cli-2" });
			await seat.waitFor(() => (seat.state()?.queue.entries?.followUp.length ?? 0) > 0, { label: "排队入列" });

			const queued = seat.state()!.queue;
			expect(queued.steering).toEqual([]);
			expect(queued.followUp).toEqual(["第二条消息"]);
			expect(queued.entries?.followUp[0]?.clientId).toBe("cli-2");
			expect(seat.notices()).toContain("已加入排队，将在当前回复生成完成后自动发送");
			// 文案承诺的是「当前回复生成完成后」——工具还在飞的时候就不能已经发出去。
			expect(seat.notices().some((t) => t.includes("工具结束后立即处理"))).toBe(false);
			expect(userTexts(seat.state()?.messages)).not.toContain(JSON.stringify([{ type: "text", text: "第二条消息" }]));

			// 放行工具 → 整轮收口 → 队列被取出执行。
			driver.finishTool();
			await firstTurn;
			await seat.waitFor(() => userTexts(seat.state()?.messages).some((t) => t.includes("第二条消息")), {
				timeoutMs: 10_000,
				label: "排队消息被取出执行",
			});
			await seat.waitFor(() => (seat.state()?.queue.entries?.followUp.length ?? 1) === 0, { label: "队列清空" });
		} finally {
			await seat.dispose();
		}
	}, 30_000);

	it("能力位跟随当前对话的驱动，而不是会话默认驱动", async () => {
		let calls = 0;
		const seat = await startRealSeat({
			// 第 1 次 = 席位默认驱动（steer: true）；之后 = 每对话一份的新驱动（steer: false）
			driverFactory: (cwd) => {
				calls += 1;
				const driver = new MockAgentDriver(cwd);
				Object.defineProperty(driver, "capabilities", {
					value: { ...driver.capabilities, supportsSteering: calls === 1 },
				});
				return driver;
			},
		});
		try {
			await seat.session.prompt("对话一");
			expect(seat.session.getCapabilities?.().steer).toBe(true);

			seat.session.newChat!();
			await seat.session.prompt("对话二");
			expect(calls).toBe(2);
			expect(seat.session.getCapabilities?.().steer).toBe(false);
		} finally {
			await seat.dispose();
		}
	}, 30_000);
});
