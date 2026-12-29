import type { ReactNode } from "react";

export interface InlineToolResultLike {
	details?: unknown;
	content?: unknown;
	isError?: boolean;
}

const CONTINUE_EVENT = "pi-web-ui:inline-tool-continue";
export const INLINE_TOOL_CONTINUE_PREFIX = "<inline-tool-continue>";

export function formatInlineToolContinuePrompt(text: string): string {
	return `${INLINE_TOOL_CONTINUE_PREFIX}${text}</inline-tool-continue>`;
}

export function isInlineToolContinueMessage(m: { role?: string; customType?: string; content?: unknown }): boolean {
	if (m.customType || m.role !== "user" || !Array.isArray(m.content)) return false;
	const first = m.content.find((b) => b && typeof b === "object" && (b as { type?: unknown }).type === "text") as
		{ text?: unknown } | undefined;
	return typeof first?.text === "string" && first.text.trimStart().startsWith(INLINE_TOOL_CONTINUE_PREFIX);
}

export function requestInlineToolContinue(text: string): void {
	if (typeof window === "undefined" || !text.trim()) return;
	window.dispatchEvent(
		new CustomEvent<{ text: string }>(CONTINUE_EVENT, {
			detail: { text: formatInlineToolContinuePrompt(text) },
		}),
	);
}

export function subscribeInlineToolContinue(handler: (text: string) => void): () => void {
	const listener = (event: Event) => {
		const text = (event as CustomEvent<{ text?: unknown }>).detail?.text;
		if (typeof text === "string" && text.trim()) handler(text);
	};
	window.addEventListener(CONTINUE_EVENT, listener);
	return () => window.removeEventListener(CONTINUE_EVENT, listener);
}

export function extractInlineToolResultText(content: unknown): string | undefined {
	if (!Array.isArray(content)) return undefined;
	for (const item of content) {
		if (!item || typeof item !== "object") continue;
		const block = item as { type?: unknown; text?: unknown };
		if (block.type === "text" && typeof block.text === "string" && block.text.trim()) {
			return block.text;
		}
	}
	return undefined;
}

export function resolveInlineToolResult<T>({
	argumentsText,
	result,
	liveText,
	statusIsError,
	parseDetail,
	parseDetailText,
	parseArgs,
}: {
	argumentsText?: string;
	result?: InlineToolResultLike;
	liveText?: string;
	statusIsError?: boolean;
	parseDetail: (details: unknown) => T | null;
	parseDetailText: (text: string | undefined) => T | null;
	parseArgs: (argumentsText: string | undefined) => T | null;
}): T | null {
	if (result?.isError || statusIsError) return null;
	if (result !== undefined) {
		return parseDetail(result.details) ?? parseDetailText(extractInlineToolResultText(result.content));
	}
	return parseDetailText(liveText) ?? parseArgs(argumentsText);
}

export interface InlineToolCardProps {
	className?: string;

	blocking?: boolean;
	settled?: boolean;
	icon?: ReactNode;
	iconClassName?: string;
	title: ReactNode;
	badge?: ReactNode;
	badgeClassName?: string;
	subtitle?: ReactNode;
	error?: string;
	actions?: ReactNode;
	children?: ReactNode;
}

export function InlineToolCard({
	className,
	blocking = false,
	settled = false,
	icon,
	iconClassName,
	title,
	badge,
	badgeClassName,
	subtitle,
	error,
	actions,
	children,
}: InlineToolCardProps) {
	const rootClass = ["bot-draft-inline", settled ? "is-settled" : "", className ?? ""].filter(Boolean).join(" ");
	return (
		<div className={rootClass} data-blocking={blocking ? "true" : "false"}>
			<div className="bot-draft-inline-head">
				<div className="bot-draft-inline-title">
					{icon && (
						<span
							className={iconClassName ? `bot-draft-inline-icon ${iconClassName}` : "bot-draft-inline-icon"}
							aria-hidden="true"
						>
							{icon}
						</span>
					)}
					<strong>{title}</strong>
				</div>
				{badge && <span className={badgeClassName ?? "lp-bot-draft-badge"}>{badge}</span>}
			</div>
			{subtitle && <p className="bot-draft-inline-sub">{subtitle}</p>}
			{children}
			{error && (
				<div className="lp-bot-drafts-error" role="alert">
					<span>{error}</span>
				</div>
			)}
			{actions && <div className="bot-draft-inline-actions">{actions}</div>}
		</div>
	);
}
