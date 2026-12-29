import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const here = path.dirname(fileURLToPath(import.meta.url));

export function getAutofillScript(): string {
	const candidates = [
		path.join(here, "..", "renderer", "autofill.js"),
		path.join(here, "..", "..", "browser", "renderer", "autofill.js"),
		path.join(here, "autofill.js"),
	];
	for (const candidate of candidates) {
		try {
			if (fs.existsSync(candidate)) return fs.readFileSync(candidate, "utf-8");
		} catch {}
	}
	return "";
}

export const AUTOFILL_SCRIPT = getAutofillScript();
