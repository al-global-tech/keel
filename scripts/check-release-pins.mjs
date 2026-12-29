#!/usr/bin/env node

import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const root = dirname(dirname(fileURLToPath(import.meta.url)));
const readJson = (rel) => JSON.parse(readFileSync(join(root, rel), "utf8"));

function shellPin(text, name) {
	const match = text.match(new RegExp(`\\$\\{${name}:-([^}]+)\\}`));
	if (!match) throw new Error(`build-runtime.sh 里找不到 ${name} 的默认值`);
	return match[1];
}

function collectPins() {
	const ffmpeg = readJson("scripts/ffmpeg-build.json");
	const bash = readJson("scripts/bash-build.json");
	const runtime = readFileSync(join(root, "mobile/local-engine/runtime/build-runtime.sh"), "utf8");

	const prootVersion = shellPin(runtime, "PROOT_VERSION");
	const prootPool = shellPin(runtime, "PROOT_POOL_URL");
	const termuxPool = shellPin(runtime, "TERMUX_POOL_BASE");
	const tallocVersion = shellPin(runtime, "LIBTALLOC_VERSION");
	const shmemVersion = shellPin(runtime, "LIBSHMEM_VERSION");
	const nodeVersion = shellPin(runtime, "NODE_VERSION");
	const nodeMirror = shellPin(runtime, "MIRROR_NODE");

	const pins = [
		{ label: "ffmpeg autobuild (win32-x64)", url: ffmpeg.url, source: "scripts/ffmpeg-build.json" },
		{ label: "busybox-w32 (Windows bash)", url: bash.url, source: "scripts/bash-build.json" },
	];
	for (const arch of ["aarch64", "x86_64"]) {
		pins.push({
			label: `proot ${prootVersion} (${arch})`,
			url: `${prootPool}/proot_${prootVersion}_${arch}.deb`,
			source: "mobile/local-engine/runtime/build-runtime.sh",
		});
		pins.push({
			label: `libtalloc ${tallocVersion} (${arch})`,
			url: `${termuxPool}/libt/libtalloc/libtalloc_${tallocVersion}_${arch}.deb`,
			source: "mobile/local-engine/runtime/build-runtime.sh",
		});
		pins.push({
			label: `libandroid-shmem ${shmemVersion} (${arch})`,
			url: `${termuxPool}/liba/libandroid-shmem/libandroid-shmem_${shmemVersion}_${arch}.deb`,
			source: "mobile/local-engine/runtime/build-runtime.sh",
		});
	}

	pins.push({
		label: `node ${nodeVersion} (mirror SHASUMS)`,
		url: `${nodeMirror}/v${nodeVersion}/SHASUMS256.txt`,
		source: "mobile/local-engine/runtime/build-runtime.sh",
	});
	pins.push({
		label: `node ${nodeVersion} (linux-arm64 tarball)`,
		url: `${nodeMirror}/v${nodeVersion}/node-v${nodeVersion}-linux-arm64.tar.xz`,
		source: "mobile/local-engine/runtime/build-runtime.sh",
	});
	return pins;
}

async function probe(url) {
	const head = await fetch(url, { method: "HEAD", redirect: "follow", signal: AbortSignal.timeout(60_000) });
	if (head.ok) return { ok: true, status: head.status };
	if (head.status !== 403 && head.status !== 405) return { ok: false, status: head.status };

	const get = await fetch(url, {
		method: "GET",
		headers: { Range: "bytes=0-0" },
		redirect: "follow",
		signal: AbortSignal.timeout(60_000),
	});
	return { ok: get.ok || get.status === 206, status: get.status };
}

const pins = collectPins();
let failed = 0;
for (const pin of pins) {
	let result;
	try {
		result = await probe(pin.url);
	} catch (error) {
		result = { ok: false, status: error instanceof Error ? error.message : String(error) };
	}
	if (result.ok) {
		console.log(`✓ ${pin.label}`);
	} else {
		failed++;
		console.error(`✗ ${pin.label} —— ${result.status}\n    ${pin.url}\n    来源：${pin.source}`);
	}
}

if (failed > 0) {
	console.error(
		`\n${failed}/${pins.length} 条发版 pin 已失效：上游清理了旧版本，发版会在构建/出包那一步炸。` +
			`\n按提示改单源里的版本号，并核对新的 sha256（ffmpeg / busybox 的 json 里带 sha256；Termux 的 deb 由 release 自带的 checksums 提供）。`,
	);
	process.exit(1);
}
console.log(`\n全部 ${pins.length} 条发版 pin 在线。`);
