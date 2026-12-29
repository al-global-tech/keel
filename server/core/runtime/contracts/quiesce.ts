export class QuiesceRejectedError extends Error {
	readonly code = "QUIESCED";

	constructor(detail: string) {
		super(`服务器正在排空存量工作（quiesce）——${detail}`);
		this.name = "QuiesceRejectedError";
	}
}

export function isQuiesceRejection(error: unknown): boolean {
	return (error as { code?: unknown } | null | undefined)?.code === "QUIESCED";
}
