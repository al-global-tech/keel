export type * from "./protocol-device.js";
export type * from "./protocol-ui.js";
export type * from "./protocol-native-cli.js";
export type * from "./protocol-canvas.js";
export type * from "./protocol-background.js";
export { BG_TASK_NOTIFICATION_TYPE, JOB_TASK_PREFIX } from "./protocol-background.js";
export type * from "./protocol-client-messages.js";
export type * from "./protocol-remote.js";
export type * from "./protocol-sessions.js";
export type * from "./protocol-session-tree.js";
export type * from "./session.js";
export type * from "./protocol-questions.js";
export type * from "./protocol-files.js";
export type * from "./protocol-models.js";
export type * from "./protocol-conversations.js";
export type * from "./protocol-skills.js";
export type * from "./protocol-server-messages.js";
export type { PromptAttachment, QueuedImageRef, QueuedPromptAttachment, TextQuote } from "./protocol-attachments.js";
export type { SchedulerRunInfo, SchedulerTaskInput, SchedulerTaskView } from "./protocol-scheduler.js";

export type ThinkingLevel = "off" | "minimal" | "low" | "medium" | "high" | "xhigh";

export type QueueMode = "all" | "one-at-a-time";

export type ContextCategory =
	"systemPrompt" | "memoryFiles" | "tools" | "skills" | "toolResults" | "messages" | "other";
export interface ContextCategoryUsage {
	category: ContextCategory;
	tokens: number;
}

export interface SamplingOverrides {
	profile?: "default" | "gemma4";
	thinkingEnabled?: boolean;
	thinkingEffort?: "low" | "medium" | "high";
	preserveThinking?: boolean;
}

export type UpdateItemKind = "webui" | "pi-core" | "package" | "git-extension" | "plugin" | "engine";
