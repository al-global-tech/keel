export interface AgentEngineCapabilities {
	remoteSsh: boolean;
	sandboxes: boolean;
	workspaceRoots: boolean;

	conversationRef: boolean;
	pageRef: boolean;
	presentFiles: boolean;

	planMode: boolean;
	delegateMode: boolean;
	subagents: boolean;

	toolPromptOverride: boolean;
	softCap: boolean;

	treeFork: boolean;
	messageEdit: boolean;

	messageDelete: boolean;
	steer?: boolean;
	ephemeralChat?: boolean;
}

export interface UiAgentPreset {
	id: string;
	trust: "system" | "user";
	isDefault: boolean;
	name?: string;
	description?: string;
	nameEn?: string;
	descriptionEn?: string;
	order?: number;
	broken?: string;
}

export interface DshPermissionOption {
	value: string;
	name: string;
	description?: string;
	nameEn?: string;
	descriptionEn?: string;
}
