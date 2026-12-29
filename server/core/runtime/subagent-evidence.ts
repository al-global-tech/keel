import { SUBAGENT_WRITE_TOOL_NAMES } from "./subagent-security-gate.js";

export type SubagentEvidenceVerdict = "pass" | "partial" | "unverified" | "blocked";

export interface SubagentEvidenceInput {
	files?: string[];
	commands?: string[];
	none?: boolean;
	blocked?: string;
}

export interface SubagentEvidence {
	files: string[];
	commands: string[];
	none: boolean;
	blocked?: string;
	verdict: SubagentEvidenceVerdict;

	issues: string[];

	warnings: string[];
	matchedFiles: number;
	matchedCommands: number;
	reportedAt: number;
}

export interface TranscriptCommand {
	command: string;
	failed: boolean;
}

export interface TranscriptFacts {
	editedFiles: string[];
	commands: TranscriptCommand[];
}

export const EVIDENCE_LIMITS = {
	files: 50,
	commands: 20,
	fieldChars: 400,
	issueListed: 5,
	warningListed: 4,
} as const;

const SHELL_TOOL_NAMES = new Set(["bash", "powershell", "shell", "sh", "run_command", "exec_command"]);

const PATH_KEYS = ["path", "file_path", "filePath", "file", "target", "dest", "destination"] as const;
const PATH_LIST_KEYS = ["paths", "files"] as const;

function isRecord(value: unknown): value is Record<string, unknown> {
	return typeof value === "object" && value !== null;
}

function oneLine(value: string, max = EVIDENCE_LIMITS.fieldChars): string {
	const s = value.replace(/\s+/g, " ").trim();
	return s.length > max ? `${s.slice(0, max)}…` : s;
}

export function normalizeCommandText(command: string): string {
	return command.replace(/\s+/g, " ").trim();
}

export function normalizeEvidencePath(path: string): string {
	const s = path.replace(/\\/g, "/").trim().replace(/^\.\//, "");
	return s.length > 1 ? s.replace(/\/+$/, "") : s;
}

function normalizeList(raw: unknown, limit: number, normalize: (s: string) => string): string[] {
	if (!Array.isArray(raw)) return [];
	const out: string[] = [];
	const seen = new Set<string>();
	for (const item of raw) {
		if (typeof item !== "string") continue;
		const value = normalize(oneLine(item));
		if (!value || seen.has(value)) continue;
		seen.add(value);
		out.push(value);
		if (out.length >= limit) break;
	}
	return out;
}

export type EvidenceErrorCode = "not_object" | "empty" | "invalid_fields";

export type NormalizedEvidence =
	{ ok: true; value: SubagentEvidenceInput } | { ok: false; error: EvidenceErrorCode; fields?: string[] };

function hasNonStringElement(raw: unknown): boolean {
	return Array.isArray(raw) && raw.some((item) => typeof item !== "string");
}

export function normalizeEvidenceInput(raw: unknown): NormalizedEvidence {
	if (raw === undefined || raw === null) return { ok: true, value: {} };
	if (!isRecord(raw)) return { ok: false, error: "not_object" };
	const badFields: string[] = [];
	if (hasNonStringElement(raw.files)) badFields.push("files");
	if (hasNonStringElement(raw.commands)) badFields.push("commands");
	if (badFields.length > 0) return { ok: false, error: "invalid_fields", fields: badFields };
	const files = normalizeList(raw.files, EVIDENCE_LIMITS.files, normalizeEvidencePath);
	const commands = normalizeList(raw.commands, EVIDENCE_LIMITS.commands, normalizeCommandText);
	const none = raw.none === true;
	const blocked = typeof raw.blocked === "string" ? oneLine(raw.blocked) || undefined : undefined;
	if (!files.length && !commands.length && !none && !blocked) return { ok: false, error: "empty" };
	return { ok: true, value: { files, commands, none, blocked } };
}

function argsOf(block: Record<string, unknown>): Record<string, unknown> | undefined {
	const raw = block.args ?? block.arguments;
	if (isRecord(raw)) return raw;
	if (typeof raw === "string" && raw.trim()) {
		try {
			const parsed: unknown = JSON.parse(raw);
			return isRecord(parsed) ? parsed : undefined;
		} catch {
			return undefined;
		}
	}
	return undefined;
}

function pathsOf(args: Record<string, unknown>): string[] {
	const out: string[] = [];
	for (const key of PATH_KEYS) {
		const value = args[key];
		if (typeof value === "string" && value.trim()) out.push(value);
	}
	for (const key of PATH_LIST_KEYS) {
		const value = args[key];
		if (!Array.isArray(value)) continue;
		for (const item of value) if (typeof item === "string" && item.trim()) out.push(item);
	}
	return out;
}

function commandOf(args: Record<string, unknown>): string {
	const value = typeof args.command === "string" ? args.command : typeof args.cmd === "string" ? args.cmd : "";
	return normalizeCommandText(value);
}

export function collectTranscriptFacts(
	messages: readonly unknown[],
	opts: { writeTools?: ReadonlySet<string> } = {},
): TranscriptFacts {
	const writeTools = opts.writeTools ?? SUBAGENT_WRITE_TOOL_NAMES;
	const edited = new Set<string>();
	const commands: TranscriptCommand[] = [];
	const byCallId = new Map<string, { command?: string }>();

	for (const message of messages) {
		if (!isRecord(message)) continue;
		if (message.role === "assistant" && Array.isArray(message.content)) {
			for (const block of message.content) {
				if (!isRecord(block) || block.type !== "toolCall") continue;
				const name = typeof block.name === "string" ? block.name : "";
				const callId =
					typeof block.toolCallId === "string" ? block.toolCallId : typeof block.id === "string" ? block.id : "";
				const args = argsOf(block);
				if (!args) continue;
				if (writeTools.has(name)) {
					for (const path of pathsOf(args)) edited.add(normalizeEvidencePath(path));
				}
				if (SHELL_TOOL_NAMES.has(name)) {
					const command = commandOf(args);
					if (!command) continue;
					commands.push({ command, failed: false });
					if (callId) byCallId.set(callId, { command });
				}
			}
			continue;
		}
		if (message.role === "bashExecution") {
			const command = normalizeCommandText(typeof message.command === "string" ? message.command : "");
			if (!command) continue;
			const exitCode = typeof message.exitCode === "number" ? message.exitCode : undefined;
			commands.push({ command, failed: exitCode !== undefined && exitCode !== 0 });
			continue;
		}
		if (message.role === "toolResult" && message.isError === true) {
			const callId = typeof message.toolCallId === "string" ? message.toolCallId : "";
			const command = callId ? byCallId.get(callId)?.command : undefined;
			if (!command) continue;
			const hit = commands.find((entry) => entry.command === command && !entry.failed);
			if (hit) hit.failed = true;
		}
	}

	return { editedFiles: [...edited], commands };
}

function samePath(a: string, b: string): boolean {
	const x = normalizeEvidencePath(a).toLowerCase();
	const y = normalizeEvidencePath(b).toLowerCase();
	if (!x || !y) return false;
	if (x === y) return true;
	return x.endsWith(`/${y}`) || y.endsWith(`/${x}`);
}

function commandMatches(claimed: string, executed: string): boolean {
	const a = normalizeCommandText(claimed);
	const b = normalizeCommandText(executed);
	if (!a || !b) return false;
	return a === b || b.includes(a);
}

function listFor(items: string[], limit: number): string {
	if (items.length <= limit) return items.join("; ");
	return `${items.slice(0, limit).join("; ")} (+${items.length - limit})`;
}

export function verifyEvidence(
	input: SubagentEvidenceInput,
	facts: TranscriptFacts,
	opts: { now?: number } = {},
): SubagentEvidence {
	const files = input.files ?? [];
	const commands = input.commands ?? [];
	const none = input.none === true;
	const blocked = input.blocked?.trim() || undefined;
	const issues: string[] = [];
	const warnings: string[] = [];

	let matchedFiles = 0;
	for (const file of files) {
		if (facts.editedFiles.some((edited) => samePath(file, edited))) matchedFiles++;
		else warnings.push(`declared file not seen in this run's edits: ${file}`);
	}

	if (none && facts.editedFiles.length > 0) {
		issues.push(
			`declared no file changes, but ${facts.editedFiles.length} file(s) were edited: ${listFor(facts.editedFiles, EVIDENCE_LIMITS.issueListed)}`,
		);
	}

	let matchedCommands = 0;
	for (const claimed of commands) {
		const hit = facts.commands.find((entry) => commandMatches(claimed, entry.command));
		if (!hit) {
			issues.push(`declared command was never run in this session: ${claimed}`);
			continue;
		}
		if (hit.failed) {
			issues.push(`declared command failed in this session: ${claimed}`);
			continue;
		}
		matchedCommands++;
	}

	if (!none && files.length > 0 && facts.editedFiles.length > 0) {
		const undeclared = facts.editedFiles.filter((edited) => !files.some((file) => samePath(file, edited)));
		if (undeclared.length > 0) {
			warnings.push(
				`${undeclared.length} file(s) were edited but not declared: ${listFor(undeclared, EVIDENCE_LIMITS.warningListed)}`,
			);
		}
	}

	let verdict: SubagentEvidenceVerdict;
	if (blocked) verdict = "blocked";
	else if (issues.length > 0) verdict = "unverified";
	else if (warnings.length > 0) verdict = "partial";
	else if (none || files.length > 0 || commands.length > 0) verdict = "pass";
	else verdict = "unverified";

	return {
		files,
		commands,
		none,
		blocked,
		verdict,
		issues: issues.slice(0, EVIDENCE_LIMITS.issueListed),
		warnings: warnings.slice(0, EVIDENCE_LIMITS.warningListed),
		matchedFiles,
		matchedCommands,
		reportedAt: opts.now ?? Date.now(),
	};
}

export function evidenceVerdictLabel(verdict: SubagentEvidenceVerdict, lang: string): string {
	if (lang === "zh") {
		switch (verdict) {
			case "pass":
				return "证据已核对";
			case "partial":
				return "部分证据未核对";
			case "blocked":
				return "自述受阻";
			default:
				return "未提供证据";
		}
	}
	switch (verdict) {
		case "pass":
			return "evidence verified";
		case "partial":
			return "partially verified";
		case "blocked":
			return "reported blocked";
		default:
			return "no evidence";
	}
}

export function formatEvidenceSummary(evidence: SubagentEvidence, lang: string): string {
	const zh = lang === "zh";
	const label = evidenceVerdictLabel(evidence.verdict, lang);
	const parts: string[] = [];
	if (evidence.files.length > 0) {
		parts.push(
			zh
				? `${evidence.matchedFiles}/${evidence.files.length} 文件`
				: `${evidence.matchedFiles}/${evidence.files.length} files`,
		);
	}
	if (evidence.commands.length > 0) {
		parts.push(
			zh
				? `${evidence.matchedCommands}/${evidence.commands.length} 命令`
				: `${evidence.matchedCommands}/${evidence.commands.length} commands`,
		);
	}
	if (evidence.none) parts.push(zh ? "声明无文件改动" : "declared no changes");
	if (evidence.blocked) parts.push(zh ? `受阻原因：${evidence.blocked}` : `blocked: ${evidence.blocked}`);
	const head =
		parts.length > 0 ? `${label}${zh ? "（" : " ("}${parts.join(zh ? "、" : ", ")}${zh ? "）" : ")"}` : label;
	const issuePart =
		evidence.issues.length > 0 ? `${zh ? "；矛盾：" : "; issues: "}${evidence.issues.join(zh ? "；" : "; ")}` : "";
	const warnPart =
		evidence.warnings.length > 0
			? `${zh ? "；疑点：" : "; warnings: "}${evidence.warnings.join(zh ? "；" : "; ")}`
			: "";
	return `${head}${issuePart}${warnPart}`;
}
