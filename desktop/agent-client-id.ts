import { randomUUID } from "node:crypto";
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";

export const AGENT_CLIENT_ID_FILENAME = "agent-client-id";
export const AGENT_CLIENT_ID_ARG_PREFIX = "--pi-agent-client-id=";

const VALID_CLIENT_ID_RE = /^[a-zA-Z0-9._-]{8,128}$/;

export function isValidAgentClientId(value: string | null | undefined): value is string {
	return typeof value === "string" && VALID_CLIENT_ID_RE.test(value.trim());
}

export function resolveOrCreateAgentClientId(userDataDir: string): string {
	const filePath = join(userDataDir, AGENT_CLIENT_ID_FILENAME);
	try {
		const existing = readFileSync(filePath, "utf8").trim();
		if (isValidAgentClientId(existing)) return existing;
	} catch {}
	const generated = randomUUID();
	try {
		mkdirSync(userDataDir, { recursive: true });
		writeFileSync(filePath, `${generated}\n`, "utf8");
	} catch {}
	return generated;
}

export function formatAgentClientIdArg(clientId: string): string {
	return `${AGENT_CLIENT_ID_ARG_PREFIX}${clientId}`;
}

export function parseAgentClientIdArg(argv: readonly string[]): string | undefined {
	for (const arg of argv) {
		if (!arg.startsWith(AGENT_CLIENT_ID_ARG_PREFIX)) continue;
		const id = arg.slice(AGENT_CLIENT_ID_ARG_PREFIX.length).trim();
		if (isValidAgentClientId(id)) return id;
	}
	return undefined;
}
