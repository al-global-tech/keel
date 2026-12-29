import { createHash, randomUUID } from "node:crypto";

export function modelSessionId(seed?: string): string {
	if (!seed) return `pi-web-${randomUUID()}`;
	return `pi-web-${createHash("sha256").update(seed).digest("hex").slice(0, 32)}`;
}
