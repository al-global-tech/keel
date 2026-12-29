import { build } from "vite";
import { build as esbuild } from "esbuild";
import { fileURLToPath } from "node:url";
import { resolve } from "node:path";
import { copyFileSync, existsSync } from "node:fs";

const root = fileURLToPath(new URL("../browser/renderer/", import.meta.url));
await build({
	configFile: false,
	root,
	base: "./",
	build: {
		outDir: resolve(root, "../../dist/browser/renderer"),
		emptyOutDir: true,
		sourcemap: false,
		rollupOptions: {
			input: Object.fromEntries(
				["shell", "panel", "newtab", "office", "workspace"].map((name) => [name, resolve(root, `${name}.html`)]),
			),
		},
	},
});

const filesToCopy = ["autofill.js", "passkey-gate.js", "translate.js"];
for (const file of filesToCopy) {
	const src = resolve(root, file);
	const dest = resolve(root, "../../dist/browser/renderer", file);
	if (existsSync(src)) copyFileSync(src, dest);
}

await esbuild({
	entryPoints: [fileURLToPath(new URL("../desktop/preload.cts", import.meta.url))],
	bundle: true,
	platform: "node",
	format: "cjs",
	target: "node22",
	external: ["electron"],
	outfile: fileURLToPath(new URL("../dist/desktop/preload.cjs", import.meta.url)),
	logLevel: "warning",
});
