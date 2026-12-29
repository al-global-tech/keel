import { existsSync, readdirSync, readFileSync, statSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import type {
	ContextFileEntry,
	DiscoveredPromptContext,
	PromptContextSource,
	SkillSummaryEntry,
} from "../runtime/context-files.js";

const CONTEXT_FILENAMES = ["AGENTS.md", "CLAUDE.md"] as const;

const MAX_CONTEXT_FILE_BYTES = 512 * 1024;

function readTextFileSafe(filePath: string): string | null {
	try {
		if (!existsSync(filePath)) return null;
		const st = statSync(filePath);
		if (!st.isFile() || st.size === 0 || st.size > MAX_CONTEXT_FILE_BYTES) return null;
		const text = readFileSync(filePath, "utf8");
		if (text.includes("\0")) return null;
		const trimmed = text.trim();
		return trimmed.length > 0 ? trimmed : null;
	} catch {
		return null;
	}
}

export function discoverPromptContextFiles(options: { cwd: string; agentDir?: string }): DiscoveredPromptContext {
	const seenPaths = new Set<string>();
	const contextFiles: ContextFileEntry[] = [];
	const appendFiles: string[] = [];
	let systemPromptFile: string | undefined;

	const addContextFile = (filePath: string) => {
		const abs = resolve(filePath);
		if (seenPaths.has(abs)) return;
		const content = readTextFileSafe(abs);
		if (!content) return;
		seenPaths.add(abs);
		contextFiles.push({ path: abs.replace(/\\/g, "/"), content });
	};

	const addAppendFile = (filePath: string) => {
		const abs = resolve(filePath);
		if (seenPaths.has(abs)) return;
		const content = readTextFileSafe(abs);
		if (!content) return;
		seenPaths.add(abs);
		appendFiles.push(content);
	};

	if (options.agentDir) {
		const globalDir = resolve(options.agentDir);
		const globalSystem = readTextFileSafe(join(globalDir, "SYSTEM.md"));
		if (globalSystem) systemPromptFile = globalSystem;
		addAppendFile(join(globalDir, "APPEND_SYSTEM.md"));
		for (const name of CONTEXT_FILENAMES) {
			addContextFile(join(globalDir, name));
		}
	}

	const ancestors: string[] = [];
	let cursor = resolve(options.cwd);
	while (true) {
		ancestors.push(cursor);
		if (existsSync(join(cursor, ".git"))) break;
		const parent = dirname(cursor);
		if (parent === cursor) break;
		cursor = parent;
	}
	ancestors.reverse();

	for (const dir of ancestors) {
		for (const name of CONTEXT_FILENAMES) {
			addContextFile(join(dir, name));
		}
	}

	const projectPiDir = join(resolve(options.cwd), ".pi");
	const projectSystem = readTextFileSafe(join(projectPiDir, "SYSTEM.md"));
	if (projectSystem) systemPromptFile = projectSystem;
	addAppendFile(join(projectPiDir, "APPEND_SYSTEM.md"));

	return {
		...(systemPromptFile ? { systemPromptFile } : {}),
		appendFiles,
		contextFiles,
	};
}

function parseSkillFrontmatter(raw: string, fallbackName: string): { name: string; description: string } {
	const match = raw.match(/^---\r?\n([\s\S]*?)\r?\n---/);
	let name = fallbackName;
	let description = "";
	if (match?.[1]) {
		for (const line of match[1].split(/\r?\n/)) {
			const m = line.match(/^\s*(name|description)\s*:\s*(.+?)\s*$/);
			if (!m) continue;
			const val = m[2]!.replace(/^["']|["']$/g, "").trim();
			if (m[1] === "name" && val) name = val;
			else if (m[1] === "description" && val) description = val;
		}
	}
	if (!description) {
		const body = raw.replace(/^---\r?\n[\s\S]*?\r?\n---\r?\n?/, "").trim();
		description =
			body
				.split(/\r?\n/)
				.find((l) => l.trim() && !l.startsWith("#"))
				?.trim()
				.slice(0, 200) ?? "";
	}
	return { name, description };
}

export function discoverSkillSummaries(options: { cwd: string; agentDir?: string }): SkillSummaryEntry[] {
	const roots: string[] = [];
	if (options.agentDir) roots.push(join(resolve(options.agentDir), "skills"));
	roots.push(join(resolve(options.cwd), ".pi", "skills"));
	roots.push(join(resolve(options.cwd), ".agents", "skills"));

	const byName = new Map<string, SkillSummaryEntry>();
	for (const root of roots) {
		if (!existsSync(root)) continue;
		let entries;
		try {
			entries = readdirSync(root, { withFileTypes: true });
		} catch {
			continue;
		}
		for (const entry of entries) {
			if (!entry.isDirectory() && !entry.isSymbolicLink()) continue;
			const skillFile = join(root, entry.name, "SKILL.md");
			const raw = readTextFileSafe(skillFile);
			if (!raw) continue;
			const { name, description } = parseSkillFrontmatter(raw, entry.name);
			byName.set(name, { name, description, filePath: skillFile.replace(/\\/g, "/") });
		}
	}
	return [...byName.values()].sort((a, b) => a.name.localeCompare(b.name));
}

export const fsPromptContextSource: PromptContextSource = {
	discover: discoverPromptContextFiles,
	skills: discoverSkillSummaries,
};
