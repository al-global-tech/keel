const HOST_OWNED_SLASH_COMMANDS: ReadonlySet<string> = new Set([
	"new",
	"name",
	"model",
	"cwd",
	"plan",
	"thinking",
	"resume",
	"reload",
	"help",
	"copy",
	"subagent",
	"pi-web-ui:quit",
]);

export function isHostOwnedSlashCommand(name: string): boolean {
	return HOST_OWNED_SLASH_COMMANDS.has(name.trim().replace(/^\/+/, ""));
}
