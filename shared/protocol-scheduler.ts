export interface SchedulerRunInfo {
	target?: "conversation" | "canvas";
	graphId?: string;
	runId?: string;
	scheduledFor?: number;
	at: number;
	ok: boolean;

	accepted?: boolean;
	durationMs: number;
	conversationId?: string;

	sessionFile?: string;
	error?: string;
	manual?: boolean;
}

export interface SchedulerTaskInput {
	target?: "conversation" | "canvas";
	graphId?: string;
	id?: string;
	name?: string;
	description?: string;
	cwd?: string;
	kind?: "cron" | "interval";
	spec?: string | number;
	timezone?: string;
	prompt?: string;

	materials?: string[];
	enabled?: boolean;
	model?: string;
	thinkingLevel?: string;
	catchUp?: "skip" | "once";
	conversationId?: string;
	sessionFile?: string;
	botId?: string;
	oneShot?: boolean;
	ownConversation?: boolean;
	newConversationPerRun?: boolean;
	engine?: string;
}

export interface SchedulerTaskView {
	target?: "conversation" | "canvas";
	graphId?: string;
	id: string;
	name: string;
	description: string;
	cwd: string;
	kind: "cron" | "interval";
	spec: string;
	timezone?: string;
	prompt: string;
	materials?: string[];
	enabled: boolean;
	model: string;
	thinkingLevel: string;
	catchUp: "skip" | "once";
	conversationId: string;
	sessionFile: string;
	botId?: string;
	oneShot: boolean;
	ownConversation?: boolean;
	newConversationPerRun: boolean;
	engine: string;
	createdAt: number;
	updatedAt: number;
	nextFire: number | null;
	lastRun: SchedulerRunInfo | null;
	history: SchedulerRunInfo[];
	running: boolean;

	runningSince?: number;
}
