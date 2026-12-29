import type { ConversationAgentProfile } from "./contracts/agent-profile.js";

export type { ConversationAgentProfile };

export const AGENT_PROFILE_CUSTOM_TYPE = "keel/agent-profile";
export const AGENT_PROFILE_LIMITS = {
	systemPrompt: 32_000,
	promptPreset: 200,
	list: 512,
	item: 1024,
} as const;

function cleanString(value: unknown, max: number): string {
	if (typeof value !== "string") return "";
	const text = value.trim();
	return text ? text.slice(0, max) : "";
}

function cleanStringList(value: unknown): string[] | undefined {
	if (!Array.isArray(value)) return undefined;
	const out: string[] = [];
	for (const raw of value) {
		const item = cleanString(raw, AGENT_PROFILE_LIMITS.item);
		if (item && !out.includes(item)) out.push(item);
		if (out.length >= AGENT_PROFILE_LIMITS.list) break;
	}
	return out;
}

export function normalizeConversationAgentProfile(value: unknown): ConversationAgentProfile | undefined {
	if (!value || typeof value !== "object" || Array.isArray(value)) return undefined;
	const raw = value as Record<string, unknown>;
	const profile: ConversationAgentProfile = {};
	const promptPreset = cleanString(raw.promptPreset, AGENT_PROFILE_LIMITS.promptPreset);
	if (promptPreset) profile.promptPreset = promptPreset;
	const systemPrompt = cleanString(raw.systemPrompt, AGENT_PROFILE_LIMITS.systemPrompt);
	if (systemPrompt) {
		profile.systemPrompt = systemPrompt;
		profile.promptMode = raw.promptMode === "replace" ? "replace" : "append";
	}

	const tools = cleanStringList(raw.tools);
	if (tools !== undefined) profile.tools = tools;
	const skills = cleanStringList(raw.skills);
	if (skills !== undefined) profile.skills = skills;
	return Object.keys(profile).length > 0 ? profile : undefined;
}

export function sameConversationAgentProfile(
	a: ConversationAgentProfile | undefined,
	b: ConversationAgentProfile | undefined,
): boolean {
	return JSON.stringify(a ?? null) === JSON.stringify(b ?? null);
}

interface EntryLike {
	type?: unknown;
	customType?: unknown;
	data?: unknown;
}

export interface AgentProfileMarker {

	profile: ConversationAgentProfile | null;
}

export function agentProfileMarkerOfEntries(entries: readonly unknown[] | undefined): AgentProfileMarker | undefined {
	if (!Array.isArray(entries)) return undefined;
	let marker: AgentProfileMarker | undefined;
	for (const item of entries) {
		const entry = item as EntryLike | undefined;
		if (!entry || entry.type !== "custom" || entry.customType !== AGENT_PROFILE_CUSTOM_TYPE) continue;
		const data = entry.data as { profile?: unknown } | null | undefined;
		if (!data || typeof data !== "object" || !("profile" in data)) continue;
		marker = { profile: data.profile === null ? null : (normalizeConversationAgentProfile(data.profile) ?? null) };
	}
	return marker;
}

interface ProfileConversation {
	meta: { agentProfile?: ConversationAgentProfile };
}

export function restoreAgentProfile(
	conv: ProfileConversation | undefined,
	opened: { getEntries?(): readonly unknown[] } | undefined,
): ConversationAgentProfile | undefined {
	if (!conv || !opened) return undefined;
	const marker = agentProfileMarkerOfEntries(opened.getEntries?.());
	if (!marker) return conv.meta.agentProfile;
	if (marker.profile === null) {
		delete conv.meta.agentProfile;
		return undefined;
	}
	if (!conv.meta.agentProfile) conv.meta.agentProfile = marker.profile;
	return conv.meta.agentProfile;
}

export function syncAgentProfileMarker(
	conv: ProfileConversation,
	opened: { getEntries?(): readonly unknown[]; appendCustomEntry?(type: string, data?: unknown): void } | undefined,
): void {
	if (!opened?.appendCustomEntry) return;
	const current = conv.meta.agentProfile;
	const marker = agentProfileMarkerOfEntries(opened.getEntries?.());
	const markerProfile = marker?.profile ?? undefined;
	if (sameConversationAgentProfile(current, markerProfile) && (marker || current === undefined)) return;
	opened.appendCustomEntry(AGENT_PROFILE_CUSTOM_TYPE, { profile: current ?? null });
}
