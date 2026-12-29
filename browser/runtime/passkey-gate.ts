import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const here = path.dirname(fileURLToPath(import.meta.url));

export function getPasskeyGateScript(): string {
	const candidates = [
		path.join(here, "..", "renderer", "passkey-gate.js"),
		path.join(here, "..", "..", "browser", "renderer", "passkey-gate.js"),
		path.join(here, "passkey-gate.js"),
	];
	for (const candidate of candidates) {
		try {
			if (fs.existsSync(candidate)) return fs.readFileSync(candidate, "utf-8");
		} catch {}
	}
	return "";
}

export const PASSKEY_GATE_SCRIPT = getPasskeyGateScript();
