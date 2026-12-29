import { createHash } from "node:crypto";
import { existsSync } from "node:fs";
import { mkdir, readFile, writeFile } from "node:fs/promises";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const root = dirname(dirname(fileURLToPath(import.meta.url)));
const args = process.argv.slice(2);
const arg = (name) => args.find((value) => value.startsWith(`--${name}=`))?.slice(name.length + 3);
const pinned = JSON.parse(await readFile(new URL("./bash-build.json", import.meta.url), "utf8"));
const platform = arg("platform") ?? `${process.platform}-${process.arch}`;
if (platform !== "win32-x64") {
	console.log(`[bash] ${platform}: no bundled bash required`);
	process.exit(0);
}
const digest = (bytes) => createHash("sha256").update(bytes).digest("hex");
const directory = join(root, "bin/bash", platform);
const target = join(directory, "bash.exe");
const manifestPath = join(directory, "build.json");

let current = false;
try {
	const manifest = JSON.parse(await readFile(manifestPath, "utf8"));
	current =
		!args.includes("--force") &&
		manifest.sha256 === pinned.sha256 &&
		existsSync(target) &&
		digest(await readFile(target)) === pinned.sha256;
} catch {}
if (current) {
	console.log(`[bash] verified bundled bash: ${target}`);
	process.exit(0);
}

console.log(`[bash] downloading pinned busybox: ${pinned.url}`);
const response = await fetch(pinned.url, { signal: AbortSignal.timeout(120_000) });
if (!response.ok) throw new Error(`bash download failed: HTTP ${response.status}`);
const bytes = Buffer.from(await response.arrayBuffer());
if (digest(bytes) !== pinned.sha256) throw new Error("bash SHA-256 mismatch");

await mkdir(directory, { recursive: true });
await writeFile(target, bytes);
await writeFile(manifestPath, JSON.stringify({ ...pinned, binarySha256: pinned.sha256 }, null, 2));
console.log(`[bash] embedded bash ready: ${target}`);
