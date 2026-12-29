import { basename } from "node:path";
import type { NativeCliConfig } from "../../../../../shared/protocol.js";

const DEFAULT_TITLE = /^(agy|claude|pi|codex|dsh|custom)\s+cli$/i;

const LEADING_MARKS = /^[@📎#]+\s*/u;
const MAX_TITLE = 30;

export function isDefaultNativeCliTitle(title: string, preset?: string, executable?: string): boolean {
	const trimmed = title.trim();
	if (!trimmed) return true;
	if (preset && trimmed.toLowerCase() === `${preset.toLowerCase()} cli`) return true;
	if (executable && trimmed.toLowerCase() === basename(executable).toLowerCase()) return true;
	return DEFAULT_TITLE.test(trimmed);
}

export function defaultNativeCliTitle(config: Pick<NativeCliConfig, "preset" | "executable">): string {
	if (config.preset !== "custom") return `${config.preset} CLI`;
	return config.executable ? basename(config.executable) : "custom CLI";
}

export function deriveNativeCliTitleFromInput(text: string, preset?: string, executable?: string): string | undefined {
	const trimmed = (text ?? "").trim();
	if (!trimmed) return undefined;
	const firstLine = trimmed.split("\n")[0].trim();
	const clean = firstLine.replace(LEADING_MARKS, "").trim() || firstLine;
	const title = clean.length > MAX_TITLE ? `${clean.slice(0, MAX_TITLE)}…` : clean;
	if (!title || isDefaultNativeCliTitle(title, preset, executable)) return undefined;
	return title;
}
