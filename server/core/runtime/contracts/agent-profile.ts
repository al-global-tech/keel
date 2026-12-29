export interface ConversationAgentProfile {

	promptPreset?: string;

	systemPrompt?: string;
	promptMode?: "append" | "replace";

	tools?: string[];

	skills?: string[];
}
