/**
 * pi session id 形状单源：标准 UUID 以及定时任务 / 外部会话的非 UUID id（如 `sched-task-xxx`）。
 * 只允许字母数字开头加 `-` / `_`，排除路径分隔符、`..` 与控制字符，保证文件名后缀匹配安全。
 */
const SESSION_ID_SHAPE = /^[A-Za-z0-9][A-Za-z0-9_-]{5,127}$/;
const UUID_SHAPE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export function isValidSessionIdShape(id: unknown): id is string {
	return typeof id === "string" && SESSION_ID_SHAPE.test(id) && !/^c-/i.test(id) && !id.includes("..");
}

/** 从转录文件名（`<ts>_<sessionId>.jsonl`）取出 sessionId；非 UUID id 保留原大小写。 */
export function sessionIdFromFileName(name: string): string | undefined {
	const lower = name.toLowerCase();
	if (!lower.endsWith(".jsonl")) return undefined;
	const stem = name.slice(0, -".jsonl".length);
	const idx = stem.lastIndexOf("_");
	if (idx < 0) return undefined;
	const candidate = stem.slice(idx + 1);
	if (!isValidSessionIdShape(candidate)) return undefined;
	return UUID_SHAPE.test(candidate) ? candidate.toLowerCase() : candidate;
}
