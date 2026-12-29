import { useSyncExternalStore } from "react";
import { appSend } from "../../app-globals";
import type { ServerMessage, SessionTreeEntry, SessionTreeFilter, SessionTreeView } from "../../types";

type SessionTreeFrame = Extract<ServerMessage, { type: "session_tree" }>;

export interface SessionTreeState {
	open: boolean;
	view: SessionTreeView | null;
	loading: boolean;

	busy: boolean;
	filter: SessionTreeFilter;
	selected: string | null;
	collapsed: ReadonlySet<string>;
	summarize: boolean;

	instructions: string;
	label: string;

	requestedConversationId: string | null;
}

const INITIAL: SessionTreeState = Object.freeze({
	open: false,
	view: null,
	loading: false,
	busy: false,
	filter: "default",
	selected: null,
	collapsed: new Set<string>(),
	summarize: false,
	instructions: "",
	label: "",
	requestedConversationId: null,
});

let state: SessionTreeState = INITIAL;
const listeners = new Set<() => void>();

function setState(patch: Partial<SessionTreeState>): void {
	state = { ...state, ...patch };
	for (const listener of listeners) listener();
}

function hasNode(nodes: readonly SessionTreeEntry[], id: string): boolean {
	for (const node of nodes) {
		if (node.id === id) return true;
		if (hasNode(node.children, id)) return true;
	}
	return false;
}

function pickSelection(view: SessionTreeView, current: string | null): string | null {
	if (current && hasNode(view.roots, current)) return current;
	return view.leafId;
}

function requestTree(conversationId: string | null, filter: SessionTreeFilter): void {
	appSend({
		type: "get_session_tree",
		...(conversationId ? { conversationId } : {}),
		filter,
	});
}

export function openSessionTree(conversationId?: string): void {
	const requested = conversationId ?? state.requestedConversationId ?? null;
	setState({ open: true, loading: true, requestedConversationId: requested });
	requestTree(requested, state.filter);
}

export function closeSessionTree(): void {
	setState({ open: false, loading: false, busy: false });
}

export function setSessionTreeFilter(filter: SessionTreeFilter): void {
	if (filter === state.filter) return;
	const open = state.open;
	setState({ filter, ...(open ? { loading: true } : {}) });
	if (open) requestTree(state.requestedConversationId, filter);
}

export function selectSessionTreeNode(id: string): void {
	if (state.busy || state.selected === id) return;
	setState({ selected: id });
}

export function toggleSessionTreeNode(id: string): void {
	const next = new Set(state.collapsed);
	if (next.has(id)) next.delete(id);
	else next.add(id);
	setState({ collapsed: next });
}

export function setSessionTreeSummarize(value: boolean): void {
	setState({ summarize: value });
}

export function setSessionTreeLabel(value: string): void {
	setState({ label: value });
}

export function setSessionTreeInstructions(value: string): void {
	setState({ instructions: value });
}

export function jumpSessionTree(): void {
	const { busy, selected, view, filter, requestedConversationId, summarize, label, instructions } = state;
	if (busy || !selected || !view?.supported || selected === view.leafId) return;
	setState({ busy: true });
	appSend({
		type: "navigate_session_tree",
		entryId: selected,
		...(requestedConversationId ? { conversationId: requestedConversationId } : {}),
		...(summarize ? { summarize: true } : {}),
		...(summarize && instructions.trim() ? { customInstructions: instructions.trim() } : {}),
		...(label.trim() ? { label: label.trim() } : {}),
		filter,
	});
}

function fillComposer(text: string): void {
	if (typeof window === "undefined" || !text) return;
	window.dispatchEvent(new CustomEvent("pi-web:fill", { detail: text }));
}

export function receiveSessionTree(msg: SessionTreeFrame): void {
	const { view, result } = msg;

	if (state.requestedConversationId && view.conversationId !== state.requestedConversationId) return;
	const patch: Partial<SessionTreeState> = {
		view,
		loading: false,
		requestedConversationId: view.conversationId || state.requestedConversationId,
	};
	patch.selected = pickSelection(view, state.selected);
	let editorText: string | undefined;
	if (result) {

		if (state.busy) {
			patch.busy = false;
			if (result.ok) {
				patch.open = false;
				patch.summarize = false;
				patch.instructions = "";
				patch.label = "";
				editorText = result.editorText;
			}
		}
	}
	setState(patch);
	if (editorText) fillComposer(editorText);
}

export function resetSessionTree(): void {
	state = { ...INITIAL, filter: state.filter };
	for (const listener of listeners) listener();
}

function subscribe(listener: () => void): () => void {
	listeners.add(listener);
	return () => listeners.delete(listener);
}

export function useSessionTreeState(): SessionTreeState {
	return useSyncExternalStore(
		subscribe,
		() => state,
		() => state,
	);
}

export function getSessionTreeState(): SessionTreeState {
	return state;
}
