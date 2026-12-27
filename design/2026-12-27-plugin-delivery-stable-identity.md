# 插件投递只认稳定身份：chatFromPlugin 去掉按 c-N 跨客户端匹配

> 状态：提案
> 日期：2026-12-27
> 对照文档：`docs/design-philosophy.md` §3 不变量 · `design/2026-12-24-unified-conversation-management.md` §2.2 / §2.4 / §5 Step 5 · `design/2026-12-21-conversation-delivery-mechanism.md` §2
> 基线：0.139.0（`e88685d9`）

## 一、背景与问题

### 1.1 事故

2026-12-27 14:20（UTC 06:20），`fatfish-secretary` 插件的「每日汇报」流程 `report` 节点调用 `host.chat(req)` 投递汇报 prompt。这条 prompt 落进了用户正在用的会话（`01a2b38b…`，设计多智能体框架那个），而不是插件自己的汇报会话（`01a2b628…`）：

| 现象                                                              | 证据                                                                                                                                                                                  |
| ----------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| 用户会话被写入渠道标记 `keel/channel: fatfish-secretary`          | 会话 JSONL 行 471                                                                                                                                                                     |
| 该会话模型被改成 `cl-ws-vllm/qwen4-35b-a3b`、`thinkingLevel: off` | 行 472-473                                                                                                                                                                            |
| 触发一次上下文压缩                                                | 行 474（`compaction`）                                                                                                                                                                |
| 灌入的 user 消息 = 汇报 prompt                                    | 行 476，与 `runs/20261227-142005-daily-brief-report/prompt.md` 逐字一致                                                                                                               |
| 此后 131 轮全跑在 qwen4 上                                        | 474 之后所有 assistant 消息 `model` 字段                                                                                                                                              |
| 插件自己的汇报会话同时存在且正确                                  | `01a2b628…`（cwd `E:\pi\fatfish`），行 5-8                                                                                                                                            |
| 写入顺序证明走的是「命中已存在会话」分支                          | 用户会话：`channel`(471) 在 `model_change`(472) **之前**（`openConv` 顺序 markChannel → applyPluginModel）；汇报会话：`model_change`(5) 在 `channel`(6) **之前**（fallback 分支顺序） |

### 1.2 根因（两处）

`server/core/runtime/app/plugin-engine-hooks.ts` 的 `chatFromPlugin`（0.139.0，函数起于 416 行）：

**1）跨客户端按 `conversationId`（`c-N`）匹配（551-558）**

```ts
if (target || targetSession) {
	for (const [ownerId, runtime] of engine.runtimes) {
		const conv =
			(target ? runtime.registry.get(target) : undefined) ??
			(targetSession ? runtime.registry.bySessionFile(targetSession) : undefined);
		if (conv) return openConv(ownerId, runtime, conv);
	}
}
```

`target = req.conversationId`（436 行）、`targetSession = req.sessionId`（439 行）。`c-N` 是每个客户端 runtime 各自从 `c-1` 起数的内存句柄（`docs/archive/architecture-plugins.md:121` 明说），遍历**所有** runtime 按它找必然撞号；而且 `conversationId` 的匹配优先级高于 `sessionId`，先命中就返回，不给 `sessionId` 纠正的机会。

**2）命中后顺手改模型 / 思考强度（531、615 行附近，`openConv` 与 fallback 分支都有）**

```ts
if (req.model) await applyPluginModel(runtime, conv, req.model);
if (req.thinkingLevel) runtime.handlers().setThinking(req.thinkingLevel as any);
```

插件带 `model` / `thinkingLevel` 是为了自己那条汇报会话，结果套到了用户会话上。

**附带**：`chatWait`（`server/plugin-host.ts:241-254`）拿 `conversationId` 当等待键，`waitRunEnd`（`server/plugins/events.ts:119-139`，`byConv` 在 183 行）在 `runId` 缺失时按 `w.conversationId === ev.conversationId` 匹配 —— 同一次误投还让插件等了 300s 超时（`runs/20261227-142005-daily-brief-report/out.log`）。

### 1.3 与既有原则的冲突

这不是新原则，是现有原则没落完：

| 出处                                                        | 原文要点                                                                                                                                                             |
| ----------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `docs/archive/architecture-plugins.md:121`                  | 「`conversationId` 是**每客户端**分配的命名空间（每个标签页都从 `c1` 起）——判定「是不是同一条对话」请看 `sessionFile`，跨标签页身份请用 `clientId` + `sessionFile`」 |
| `docs/archive/architecture-plugins.md:156`                  | `host.chat` 契约：「已绑定通道会话中的网页续聊可按稳定 `sessionId` 回传……**不能凭局部 `conversationId` 猜测**」                                                      |
| `docs/archive/architecture-runtime.md:138`                  | 定时任务寻址：「只认持久身份；运行时 `c<N>` 是每客户端各自的序号，**不参与寻址、不写回绑定**」                                                                       |
| `design/2026-12-21-conversation-delivery-mechanism.md` §2   | 「投递绑定跟会话走，与 `clientId` 解耦：投递路由锚定在稳定的会话身份（`sessionFile` / 宿主分配的 `bindingId`）与轮次句柄（`runId`）上」                              |
| `design/2026-12-24-unified-conversation-management.md` §2.2 | 唯一身份 `SessionKey { engine, id }`；pi 的 `key.id` = 会话 UUID（未落盘的新会话创建时就定永久 UUID）；`handleId`（`c-N`）退场（§2.2-3、§5 Step 5）                  |

已按这条原则做好的对照（不重复改）：`scheduler-executor.ts:112-125`（有转录先按转录找）、`subagent-managed.ts:41-42`（`VOLATILE_CONV_ID`，同 bootId 才认）、`plan-store.ts:54-58`（落盘只写 session id）。

## 二、方案

### 2.1 一句话

**插件投递的寻址只认稳定身份（`sessionId` = 会话 UUID / `sessionFile` 转录路径），运行只认 `runId`；`conversationId`（`c-N`）不参与跨客户端匹配、不落盘、不回落 `activeConv`。**

### 2.2 具体改动

**A. `chatFromPlugin` 寻址（`plugin-engine-hooks.ts:551-558`）**

解析顺序改为：

1. `req.sessionId` → 跨 runtime 按 `bySessionFile(sessionId)` 精确匹配（路径是稳定身份，可跨客户端：会话可能被别的客户端打开着）。
2. 只给了 `req.conversationId` 时 → **只在发起方 `clientId` 自己的 runtime 里** `registry.get(conversationId)`；删掉跨 runtime 的循环。
3. 都没有 → 走新建/续开（现状 fallback 路径）。

**B. 去掉 `activeConv()` 兜底（`plugin-engine-hooks.ts:603-606`）**

现状 `target || targetSession` 为空时会取 `runtime.registry.activeConv()` —— 插件的投递会落到「碰巧活跃」的会话。改为：插件投递一律不认 `activeConv`，无地址就 `createConversation`（与 `newConversation` 分支一致）。

**C. 模型 / 思考只对「本渠道自己的会话」生效（531、615 行）**

`applyPluginModel` / `setThinking` 前加归属判定：`conv.meta.channel === normalizeChannelName(pluginId)`（或 `ownerClientId === clientId`）才允许改；对用户会话的投递只发文本，不动模型与思考强度。

**D. `chatWait` 只按 `runId` 等待（`server/plugin-host.ts:241-254` + `server/plugins/events.ts:119-139, 183`）**

- `chatWait` 的等待键改成 `sent.runId`（已是 `pr-<uuid>`，全局唯一）；
- `waitRunEnd` 的 `byConv` 分支（183 行）删除：无 `runId` 时 `chatWait` 直接回 `{ ok: false, error: "chatWait 需要 runId" }`，不再按 `conversationId` 猜。

**E. 回执与契约（`plugin-engine-hooks.ts:544-549`、`server/plugin-host.ts`）**

- 回执 `{ conversationId, clientId, sessionId, runId }` 字段保留，语义收紧：`sessionId` 是唯一可持久化身份；`conversationId` 标注「本客户端运行时临时别名，不可持久化、不可跨客户端」。
- 插件 API 说明（`docs/archive/architecture-plugins.md` 为只读归档，按 `docs/README.md` 不再维护）：语义收紧写进本设计稿与 `plugin-host.ts` / `plugin-engine-hooks.ts` 的类型注释；若要把 `conversationId` 从契约里删掉，另开协议 bump。

**F. 同一族的其余入口（第二批，可另开 PR）**

- `server/modules/plugin-client-ports/index.ts:91-129`：`conversationWriter` / `runSteerer` / `runAborter` 走 `pickClient()`（最近活跃客户端）+ `id`（c-N）；`plugin-engine-hooks.ts:210-247` 的 `writeForPlugins` / `steerForPlugins` / `abortForPlugins` 在该 runtime 里 `registry.get(id)`。建议改为接受 `sessionId`，或要求 `(clientId, conversationId)` 成对。
- `server/scheduler-persistence.ts`（130/294/345/373/461 行）仍落盘 `conversationId`（老任务兼容）；执行侧已优先 `sessionFile`（`scheduler-executor.ts:112-125`），新任务不再写 `conversationId` 即可。

### 2.3 不做的事

- 不给 `c-N` 加「全局唯一前缀」之类补丁：仍是进程内句柄，重启失效；`design/2026-12-24` §2.2 已定 `handleId` 退场。
- 不动 `session_rows` / 前端：0.139.0 已把侧栏折叠键统一为 `familyId = sessionKeyId(row.key)`（`web/src/features/sidebar/session-row-view.ts:50`）。
- 不重写 `conversation-manager`：`AliasIndex`（`server/core/runtime/conversation-manager/keys.ts`）已就位，后续可让 `chatFromPlugin` 的解析复用别名表；本次只做「去掉跨客户端 `c-N` 匹配」的最小闭环。

## 三、成本与取舍

1. **兼容**：现有渠道插件（qq / feishu / …）可能存了 `conversationId` 并回传。保留「同 `clientId` 内按 `conversationId` 匹配」的窄口子——不跨客户端就不会撞号；要跨客户端就用 `sessionId`。
2. **不选「按 conversationId 匹配但校验归属」**：`c-N` 本身是易失键，校验归属要把 owner 映射塞进请求，收益不如直接用 UUID。
3. **失败路径**：查不到 → 明确错误或新建，绝不回落 `activeConv` / `activeCwd` 同名会话（与 `design/2026-12-24` §2.2「解析失败返回 `session_not_found`，绝不退化到 `activeId` 旧会话」一致）。
4. **对插件的影响**：`fatfish-secretary` 的 `sessions.json` 已存 `sessionId`，只需不再回传 `conversationId`；其他插件迁移一次即可。

## 四、不变量与守卫

| 不变量                                                                                                                                      | 守卫（就近测试）                                                                                                                                                                     |
| ------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| 1. 跨客户端投递只认稳定身份：两个 runtime 各有 `c-2`，按 `sessionId` 投递只命中该会话；按 `conversationId` 投递只在发起方 `clientId` 内解析 | `server/core/runtime/app/plugin-engine-hooks.test.ts`：两个 runtime 各造 `c-2`；断言 `chat({ sessionId })` 只写目标会话；`chat({ conversationId: "c-2" })` 不写别的 runtime 的 `c-2` |
| 2. 投递不改非本渠道会话的模型 / 思考强度                                                                                                    | 同上：断言目标会话的 `model` / `thinkingLevel` 未变                                                                                                                                  |
| 3. 无地址投递不落 `activeConv`                                                                                                              | 同上：无 `sessionId` / `conversationId` 时新建一条，活跃会话消息数不变                                                                                                               |
| 4. `chatWait` 只按 `runId` 认领                                                                                                             | `server/plugins/events.test.ts`（就近）：无 `runId` 时 `waitRunEnd` 不按 `conversationId` 匹配                                                                                       |

## 五、实施步骤

1. **Step 1**：`chatFromPlugin` 去掉跨 runtime `conversationId` 匹配 + 去掉 `activeConv` 兜底；补单测。
2. **Step 2**：模型 / 思考归属判定（只对 `conv.meta.channel === channel` 的会话生效）；补单测。
3. **Step 3**：`chatWait` / `waitRunEnd` 只认 `runId`；补单测。
4. **Step 4**：回执语义与类型注释（`plugin-engine-hooks.ts` / `plugin-host.ts`）；插件侧 `fatfish-secretary` 不再落盘 `conversationId`。
5. **Step 5（可选）**：`writeForPlugins` / `steerForPlugins` / `abortForPlugins` + `plugin-client-ports` 接受稳定身份。

每步独立跑提交前三连验：`npx prettier --write <改动文件>` → `npm run typecheck` → `npx vitest run <相关单测>`。

## 六、审阅对照（`design/README.md` 清单）

- **属于哪一层**：改动全在 server（`plugin-engine-hooks.ts`、`plugin-host.ts`、`plugins/events.ts`），协议类型不动，依赖方向 `shared ← server ← web` 不变。
- **有没有第二份实现**：不新增解析器；沿用 `registry.bySessionFile`（已有）与 `SessionKey` 语义；不动 `conversation-manager`。
- **协议是否先行**：本次不改 `shared/` 协议（`host.chat` 请求字段不变，只收紧语义）；要删 `conversationId` 字段则另行 bump。
- **失败路径**：查不到 → 明确错误 / 新建，不回落；拒而不抛。
- **守卫测试**：就近 `plugin-engine-hooks.test.ts`、`plugins/events.test.ts`。
- **需要同步的活文档**：`docs/project-outline.md`（如新增/改名模块）；`docs/archive/*` 只读，不再改。
