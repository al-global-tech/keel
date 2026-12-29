import { useCallback, useMemo, useRef, useState, type ReactNode, type RefObject } from "react";
import { useT } from "../../i18n";
import type { UiMessage } from "../../types";
import { useComposerComplete } from "./use-composer-complete";

export interface ComposerGhostOptions {
	enabled: boolean;
	minChars: number;
	autoContinue: boolean;
	connected: boolean;
	text: string;
	taRef: RefObject<HTMLTextAreaElement | null>;

	menuOpen: boolean;
	messages: UiMessage[];
	cwd?: string;
	attachments: ReadonlyArray<{ name?: string; path?: string }>;

	model?: { provider?: string; id?: string } | null;

	applyText: (next: string) => void;
}

export interface ComposerGhost {
	mirrorRef: RefObject<HTMLDivElement | null>;

	overlay: ReactNode;
	onScroll: (e: { currentTarget: HTMLTextAreaElement }) => void;
	onCompositionStart: () => void;
	onCompositionEnd: () => void;

	handleKeyDown: (e: {
		key: string;
		shiftKey: boolean;
		ctrlKey: boolean;
		metaKey: boolean;
		altKey: boolean;
		preventDefault: () => void;
	}) => boolean;
}

export function useComposerGhost({
	enabled,
	minChars,
	autoContinue,
	connected,
	text,
	taRef,
	menuOpen,
	messages,
	cwd,
	attachments,
	model,
	applyText,
}: ComposerGhostOptions): ComposerGhost {
	const t = useT();
	const mirrorRef = useRef<HTMLDivElement>(null);
	const [composing, setComposing] = useState(false);
	const attachmentNames = useMemo(() => attachments.map((a) => a.name || a.path || "").filter(Boolean), [attachments]);
	const fallbackModel = model?.provider && model?.id ? `${model.provider}/${model.id}` : undefined;

	const { ghost, status, errorMessage, acceptAll, acceptWord, dismiss } = useComposerComplete({
		enabled,
		minChars,
		autoContinue,
		connected,
		text,
		taRef,
		menuOpen,
		composing,
		messages,
		cwd,
		attachmentNames,
		fallbackModel,
	});

	const accept = useCallback(
		(next: string | null) => {
			if (next != null) applyText(next);
		},
		[applyText],
	);

	const handleKeyDown = useCallback<ComposerGhost["handleKeyDown"]>(
		(e) => {
			if (!ghost) return false;
			if (e.key === "Tab" && !e.shiftKey && !e.ctrlKey && !e.metaKey && !e.altKey) {
				e.preventDefault();
				accept(acceptAll());
				return true;
			}
			if (e.key === "ArrowRight" && e.altKey && !e.ctrlKey && !e.metaKey) {
				e.preventDefault();
				accept(acceptWord());
				return true;
			}
			if (e.key === "Escape" && !e.ctrlKey && !e.metaKey && !e.altKey) {
				e.preventDefault();
				dismiss();
				return true;
			}
			return false;
		},
		[ghost, accept, acceptAll, acceptWord, dismiss],
	);

	const onScroll = useCallback((e: { currentTarget: HTMLTextAreaElement }) => {
		if (mirrorRef.current) mirrorRef.current.scrollTop = e.currentTarget.scrollTop;
	}, []);

	const overlay: ReactNode = (
		<>
			{ghost && (
				<div ref={mirrorRef} className="composer-ghost-mirror" aria-hidden="true">
					<span className="composer-ghost-prefix">{text}</span>
					<span className="composer-ghost-text">{ghost}</span>
				</div>
			)}
			{ghost ? (
				<button
					type="button"
					className="composer-ghost-accept"
					onMouseDown={(e) => e.preventDefault()}
					onClick={() => accept(acceptAll())}
				>
					{t("composerCompleteAccept")}
				</button>
			) : status === "loading" ? (
				<span className="composer-ghost-status" aria-live="polite">
					<span className="composer-ghost-spinner" aria-hidden="true" />
					{t("composerCompleteLoading")}
				</span>
			) : status === "error" ? (
				<span className="composer-ghost-status is-error" aria-live="polite" title={errorMessage || undefined}>
					{errorMessage ? `${t("composerCompleteFailed")}: ${errorMessage.slice(0, 120)}` : t("composerCompleteFailed")}
				</span>
			) : null}
		</>
	);

	return {
		mirrorRef,
		overlay,
		onScroll,
		onCompositionStart: () => setComposing(true),
		onCompositionEnd: () => setComposing(false),
		handleKeyDown,
	};
}
