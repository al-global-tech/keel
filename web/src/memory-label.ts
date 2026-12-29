export type MemoryNodeKind = "doc" | "folder";

export interface MemoryLabelSources {

	aliases: Readonly<Record<string, string>>;

	botNames: Readonly<Record<string, string>>;
}

const BOT_NAMESPACE = "bot";

const MULTI_SEGMENT_NAMESPACES = new Set(["bot", "plugin", "workspace"]);

function splitPath(path: string): string[] {
	return String(path ?? "")
		.trim()
		.replace(/\\/g, "/")
		.split("/")
		.filter(Boolean);
}

export function botIdOfMemoryPath(path: string): string | null {
	const parts = splitPath(path);
	return parts[0] === BOT_NAMESPACE && parts.length >= 2 ? parts[1] : null;
}

function scopeOfSegments(parts: string[]): string | null {
	if (parts.length === 0) return null;
	return MULTI_SEGMENT_NAMESPACES.has(parts[0]) && parts.length >= 2 ? `${parts[0]}/${parts[1]}` : parts[0];
}

export function splitMemoryScopePath(raw: string): { scope: string; path: string } | null {
	const parts = splitPath(raw);
	if (parts.length === 0) return null;
	const withMd = (name: string) => (name.toLowerCase().endsWith(".md") ? name : `${name}.md`);
	if (parts.length === 1) return { scope: "global", path: withMd(parts[0]) };
	const scope = scopeOfSegments(parts.slice(0, -1));
	if (!scope) return null;
	const rest = parts.slice(scope.split("/").length, -1);
	return { scope, path: [...rest, withMd(parts[parts.length - 1])].join("/") };
}

export function memoryNodeLabel(
	node: { kind: MemoryNodeKind; path: string; name: string },
	sources: MemoryLabelSources,
): string {
	const path = splitPath(node.path).join("/");
	const alias = sources.aliases[path]?.trim();
	if (alias) return alias;
	const botId = botIdOfMemoryPath(path);

	if (node.kind === "folder" && botId !== null && path === `${BOT_NAMESPACE}/${botId}`) {
		return sources.botNames[botId]?.trim() || node.name;
	}
	return node.name;
}

export function memoryPathLabels(
	input: { path: string; kind: MemoryNodeKind; leafName?: string },
	sources: MemoryLabelSources,
): { path: string; label: string }[] {
	const parts = splitPath(input.path);
	const out: { path: string; label: string }[] = [];
	let acc = "";
	for (let i = 0; i < parts.length; i++) {
		acc = acc ? `${acc}/${parts[i]}` : parts[i];
		const isLeaf = i === parts.length - 1;
		const kind: MemoryNodeKind = isLeaf ? input.kind : "folder";
		const name = isLeaf ? (input.leafName ?? (kind === "doc" ? parts[i].replace(/\.md$/i, "") : parts[i])) : parts[i];
		out.push({ path: acc, label: memoryNodeLabel({ kind, path: acc, name }, sources) });
	}
	return out;
}
