export interface SkillSummaryEntry {
	readonly name: string;
	readonly description: string;
	readonly filePath: string;
}

export interface ContextFileEntry {
	readonly path: string;
	readonly content: string;
}

export interface DiscoveredPromptContext {
	readonly systemPromptFile?: string;
	readonly appendFiles: readonly string[];
	readonly contextFiles: readonly ContextFileEntry[];
}

export interface PromptContextSource {
	discover(options: { cwd: string; agentDir?: string }): DiscoveredPromptContext;
	skills(options: { cwd: string; agentDir?: string }): readonly SkillSummaryEntry[];
}

export function formatContextFilesSection(files: readonly ContextFileEntry[]): string {
	if (files.length === 0) return "";
	return [
		"<project_context>",
		"",
		"Project-specific instructions and guidelines:",
		"",
		...files.map((f) => `<project_instructions path="${f.path}">\n${f.content}\n</project_instructions>`),
		"",
		"</project_context>",
	].join("\n");
}

export function formatSkillsSection(skills: readonly SkillSummaryEntry[]): string {
	if (skills.length === 0) return "";
	const lines = skills.map((s) => `- ${s.name}: ${s.description || s.filePath} (file: ${s.filePath})`);
	return ["<available_skills>", ...lines, "</available_skills>"].join("\n");
}
