import type { KeyboardEventHandler, ClipboardEventHandler, RefObject } from "react";
import { useT } from "../../i18n";
import { composerPlaceholder, type ComposerPlaceholderInput } from "./composer-placeholder";
import type { ComposerGhost } from "./use-composer-ghost";

export interface ComposerTextAreaProps {
	taRef: RefObject<HTMLTextAreaElement | null>;
	value: string;
	placeholder: Omit<ComposerPlaceholderInput, "t">;
	disabled: boolean;
	ghost: ComposerGhost;
	onChange: (value: string, caret: number) => void;

	onSelect?: (el: HTMLTextAreaElement) => void;
	onBlur?: () => void;
	onKeyDown: KeyboardEventHandler<HTMLTextAreaElement>;
	onPaste: ClipboardEventHandler<HTMLTextAreaElement>;

	onCompositionEnd?: () => void;
}

export function ComposerTextArea({
	taRef,
	value,
	placeholder,
	disabled,
	ghost,
	onChange,
	onSelect,
	onBlur,
	onKeyDown,
	onPaste,
	onCompositionEnd,
}: ComposerTextAreaProps) {
	const t = useT();
	return (
		<div className="composer-ta-wrap">
			{ghost.overlay}
			<textarea
				ref={taRef}
				value={value}
				rows={1}
				placeholder={composerPlaceholder({ t, ...placeholder })}
				disabled={disabled}
				onChange={(e) => onChange(e.target.value, e.target.selectionStart ?? e.target.value.length)}
				onScroll={ghost.onScroll}
				onSelect={(e) => onSelect?.(e.target as HTMLTextAreaElement)}
				onCompositionStart={ghost.onCompositionStart}
				onCompositionEnd={() => {
					ghost.onCompositionEnd();
					onCompositionEnd?.();
				}}
				onBlur={onBlur}
				onKeyDown={onKeyDown}
				onPaste={onPaste}
			/>
		</div>
	);
}
