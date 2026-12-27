import http from "node:http";
import type { AddressInfo } from "node:net";
import { setTimeout as sleep } from "node:timers/promises";

export interface MockLlmToolCall {
	name: string;
	arguments: unknown;
	id?: string;
}

export interface MockLlmStep {
	/** 只匹配最后一条 user 消息文本（推荐，避免历史消息里的旧关键词抢规则）。 */
	matchLast?: string;
	/** 匹配最后一条 role="tool" 消息内容（用于工具结果回来后的续轮规则）。 */
	matchTool?: string;
	/** 仅匹配非流式请求（如标题生成/摘要）；默认 undefined 表示只匹配流式主对话请求。 */
	nonStream?: boolean;
	/** 匹配整个 messages 序列化文本。 */
	match?: string;
	text?: string;
	reasoning?: string;
	toolCalls?: MockLlmToolCall[];
	/** 每个 chunk 之间的延时（ms），用于构造可控慢流式窗口。 */
	delayMs?: number;
	/** HTTP 错误状态码（如 502/429），触发真实报错链路。 */
	status?: number;
	errorMessage?: string;
	/** 输出到指定 chunk 数后直接掐断 socket（模拟流式中途断流）。 */
	truncateAfterChunks?: number;
	/** 消费后是否保留该规则供后续匹配。 */
	sticky?: boolean;
}

export interface RecordedLlmRequest {
	model?: string;
	stream?: boolean;
	messages: Array<{ role: string; content: unknown; [key: string]: unknown }>;
}

export interface MockOpenAiServer {
	baseUrl: string;
	requests: RecordedLlmRequest[];
	push(rules: MockLlmStep[]): void;
	clear(): void;
	close(): Promise<void>;
}

function contentToText(content: unknown): string {
	if (typeof content === "string") return content;
	if (Array.isArray(content)) {
		return content
			.map((part) => {
				if (part && typeof part === "object" && "text" in part) return String((part as { text?: unknown }).text ?? "");
				return "";
			})
			.join("\n");
	}
	return content == null ? "" : JSON.stringify(content);
}

function pickRule(rules: MockLlmStep[], messages: RecordedLlmRequest["messages"], isStream: boolean): MockLlmStep {
	const users = messages.filter((m) => m.role === "user");
	const tools = messages.filter((m) => m.role === "tool");
	const lastUser = users.length ? contentToText(users[users.length - 1].content) : "";
	const lastTool = tools.length ? contentToText(tools[tools.length - 1].content) : "";
	const blob = JSON.stringify(messages);
	// 输入框的 AI 续写提示（「请直接输出紧接在…末尾的续写文本」）属于后台辅助请求，
	// 不消费面向用户主对话的规则，且返回空串避免在输入框生成灰色补全词干扰发送。
	const isContinuationProbe = blob.includes("续写文本");
	if (isContinuationProbe) return { text: "" };
	return (
		rules.find((r) => {
			const wantNonStream = r.nonStream === true;
			if (wantNonStream !== !isStream) return false;
			if (isContinuationProbe && r.nonStream !== true) return false;
			if (r.matchLast !== undefined && !lastUser.includes(r.matchLast)) return false;
			if (r.matchTool !== undefined && !lastTool.includes(r.matchTool)) return false;
			if (r.match !== undefined && !blob.includes(r.match)) return false;
			return true;
		}) ?? { text: "MOCK_DEFAULT_REPLY" }
	);
}

/** 自包含 OpenAI 兼容 Mock LLM（动态空闲端口，无任何外部依赖）。 */
export async function startMockOpenAiLlm(): Promise<MockOpenAiServer> {
	const rules: MockLlmStep[] = [];
	const requests: RecordedLlmRequest[] = [];

	const server = http.createServer(async (req, res) => {
		const chunks: Buffer[] = [];
		for await (const c of req) chunks.push(Buffer.from(c));
		const raw = Buffer.concat(chunks).toString("utf8");

		if (req.method === "POST" && req.url === "/__rules") {
			const body = JSON.parse(raw || "{}") as { clear?: boolean; rules?: MockLlmStep[] };
			if (body.clear) {
				rules.length = 0;
				requests.length = 0;
			}
			if (body.rules?.length) rules.push(...body.rules);
			res.writeHead(200, { "content-type": "application/json" });
			res.end(JSON.stringify({ ok: true }));
			return;
		}

		if (req.method === "POST" && req.url?.endsWith("/chat/completions")) {
			let body: RecordedLlmRequest & Record<string, unknown> = { messages: [] };
			try {
				body = JSON.parse(raw) as RecordedLlmRequest & Record<string, unknown>;
			} catch {
				// keep empty messages
			}
			const messages = Array.isArray(body.messages) ? body.messages : [];
			const rawBlob = JSON.stringify(messages);
			const isProbe = rawBlob.includes("续写文本") || (body.stream === false && !rules.some((r) => r.nonStream));
			// 只把面向主对话的请求记入 requests，避免输入框续写探测污染请求计数与顺序断言。
			if (!isProbe) requests.push({ model: body.model, stream: body.stream, messages });
			const step = pickRule(rules, messages, body.stream !== false);
			if (!step.sticky && !("matchLast" in step) && !("matchTool" in step) && !("match" in step)) {
				// 未命中显式规则的兜底回复不消费队列
			} else if (!step.sticky) {
				const idx = rules.indexOf(step);
				if (idx >= 0) rules.splice(idx, 1);
			}
			const model = body.model || "mock-gpt";
			if (step.status && step.status >= 400) {
				res.writeHead(step.status, { "content-type": "application/json" });
				res.end(JSON.stringify({ error: { message: step.errorMessage ?? `mock HTTP ${step.status}` } }));
				return;
			}

			if (body.stream === false) {
				res.writeHead(200, { "content-type": "application/json" });
				res.end(
					JSON.stringify({
						id: `chatcmpl-${Date.now()}`,
						object: "chat.completion",
						created: Math.floor(Date.now() / 1000),
						model,
						choices: [
							{
								index: 0,
								message: {
									role: "assistant",
									content: step.text ?? null,
									...(step.toolCalls?.length
										? {
												tool_calls: step.toolCalls.map((tc, i) => ({
													id: tc.id ?? `call_${Date.now()}_${i}`,
													type: "function",
													function: {
														name: tc.name,
														arguments:
															typeof tc.arguments === "string" ? tc.arguments : JSON.stringify(tc.arguments ?? {}),
													},
												})),
											}
										: {}),
								},
								finish_reason: step.toolCalls?.length ? "tool_calls" : "stop",
							},
						],
					}),
				);
				return;
			}

			res.writeHead(200, {
				"content-type": "text/event-stream; charset=utf-8",
				"cache-control": "no-cache",
				connection: "keep-alive",
			});
			const id = `chatcmpl-${Date.now()}`;
			const send = (delta: Record<string, unknown>, finish: string | null = null) => {
				res.write(
					`data: ${JSON.stringify({ id, object: "chat.completion.chunk", model, choices: [{ index: 0, delta, finish_reason: finish }] })}\n\n`,
				);
			};
			send({ role: "assistant" });

			if (step.toolCalls?.length) {
				step.toolCalls.forEach((tc, i) => {
					send({
						tool_calls: [
							{
								index: i,
								id: tc.id ?? `call_${Date.now()}_${i}`,
								type: "function",
								function: {
									name: tc.name,
									arguments: typeof tc.arguments === "string" ? tc.arguments : JSON.stringify(tc.arguments ?? {}),
								},
							},
						],
					});
				});
				send({}, "tool_calls");
			} else {
				const pieces = contentToText(step.text ?? "MOCK_DEFAULT_REPLY").match(/[\s\S]{1,8}/g) ?? [""];
				for (let i = 0; i < pieces.length; i++) {
					if (step.truncateAfterChunks !== undefined && i >= step.truncateAfterChunks) {
						res.destroy();
						return;
					}
					send({ content: pieces[i] });
					if (step.delayMs) await sleep(step.delayMs);
				}
				send({}, "stop");
			}
			res.write("data: [DONE]\n\n");
			res.end();
		}
	});

	await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
	const { port } = server.address() as AddressInfo;
	return {
		baseUrl: `http://127.0.0.1:${port}/v1`,
		requests,
		push: (next) => rules.push(...next),
		clear: () => {
			rules.length = 0;
			requests.length = 0;
		},
		close: () =>
			new Promise<void>((resolve) => {
				server.closeAllConnections?.();
				server.close(() => resolve());
			}),
	};
}
