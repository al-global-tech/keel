const EMPTY_ARGS_TEXT = /^(?:\{\s*\}|\[\s*\]|null)$/;

function isEmptyPlainObject(value: unknown): boolean {
	if (Array.isArray(value)) return value.length === 0;
	if (value === null || typeof value !== "object") return false;
	return Object.keys(value as Record<string, unknown>).length === 0;
}

export function hasToolArguments(args: unknown): boolean {
	return formatToolArgumentsText(args, { pretty: false }) !== undefined;
}

export function formatToolArgumentsText(args: unknown, opts: { pretty?: boolean } = {}): string | undefined {
	if (args === undefined || args === null || isEmptyPlainObject(args)) return undefined;
	const text = opts.pretty === false ? JSON.stringify(args) : JSON.stringify(args, null, 2);

	return hasToolArgumentsText(text) ? text : undefined;
}

export function hasToolArgumentsText(argumentsText?: string): boolean {
	if (typeof argumentsText !== "string") return false;
	const text = argumentsText.trim();
	if (!text) return false;
	return !EMPTY_ARGS_TEXT.test(text);
}
