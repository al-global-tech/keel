import { ensureDesktopService } from "./desktop-bootstrap.mjs";

await ensureDesktopService({ reason: "install" });

async function ensureBash() {
	if (process.platform !== "win32") return;
	let mod;
	try {
		mod = await import("../dist/server/windows-bash.js");
	} catch {
		return;
	}
	const ready = mod.resolveWindowsBash();
	if (ready) {
		console.log(`[bash] using existing shell: ${ready}`);
		return;
	}
	const result = await mod.installWindowsBash();
	if (result.ok) console.log(`[bash] installed: ${result.path}`);
	else console.warn(`[bash] no bash available (${result.reason}); install Git for Windows or set KEEL_SHELL`);
}

try {
	await ensureBash();
} catch (error) {
	console.warn(`[bash] install-time bash setup failed: ${error instanceof Error ? error.message : String(error)}`);
}
