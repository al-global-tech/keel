import { parseFileMutationArgs, type DiffHunk, type FileDiffData } from "./file-diff";

export interface ToolFileLineRange {
	lineStart?: number;
	lineEnd?: number;
}

function positiveInt(value: unknown): number | undefined {
	if (typeof value !== "number" || !Number.isFinite(value)) return undefined;
	const n = Math.floor(value);
	return n > 0 ? n : undefined;
}

function regexInt(text: string, key: string): number | undefined {
	const match = new RegExp(`"${key}"\\s*:\\s*(\\d+)`).exec(text);
	if (!match) return undefined;
	return positiveInt(parseInt(match[1], 10));
}

export function readLineRangeFromArgs(argumentsText?: string): ToolFileLineRange {
	if (!argumentsText) return {};

	let parsed: unknown = null;
	try {
		parsed = JSON.parse(argumentsText);
	} catch {
		parsed = null;
	}

	let start: number | undefined;
	let limit: number | undefined;
	if (parsed && typeof parsed === "object") {
		const args = parsed as Record<string, unknown>;
		start = positiveInt(args.offset) ?? positiveInt(args.startLine) ?? positiveInt(args.start);
		limit = positiveInt(args.limit);
	} else {
		start =
			regexInt(argumentsText, "offset") ?? regexInt(argumentsText, "startLine") ?? regexInt(argumentsText, "start");
		limit = regexInt(argumentsText, "limit");
	}

	if (start === undefined || start <= 1) return {};
	return {
		lineStart: start,
		...(limit !== undefined ? { lineEnd: start + limit - 1 } : {}),
	};
}

export function changedLineRange(hunks: DiffHunk[]): ToolFileLineRange {
	if (!Array.isArray(hunks) || hunks.length === 0) return {};

	for (const hunk of hunks) {
		let lineStart: number | undefined;
		let lineEnd: number | undefined;
		for (const line of hunk.lines ?? []) {
			if (line.type !== "add" && line.type !== "del") continue;
			const lineNumber = positiveInt(line.newLineNum) ?? positiveInt(line.oldLineNum);
			if (lineNumber === undefined) continue;
			if (lineStart === undefined) lineStart = lineNumber;
			lineEnd = lineNumber;
		}
		if (lineStart !== undefined) return { lineStart, lineEnd: lineEnd ?? lineStart };
	}

	return {};
}

export interface ToolFileTarget {
	path: string;
	lineStart?: number;
	lineEnd?: number;
}

export function toolFileTarget(
	tool: { name: string; argumentsText?: string },
	hints: { path?: string },
	details?: unknown,
	output?: string,
	fileDiff?: FileDiffData | null,
): ToolFileTarget | null {
	const path = hints.path;
	if (!path) return null;
	if (tool.name === "read") return { path, ...readLineRangeFromArgs(tool.argumentsText) };
	const diff = fileDiff ?? parseFileMutationArgs(tool.name, tool.argumentsText, details, output);
	if (!diff) return null;
	if (diff.isWrite) return { path };
	return { path, ...changedLineRange(diff.hunks) };
}
