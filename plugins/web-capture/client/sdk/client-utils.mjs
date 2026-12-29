export function esc(s) {
	return String(s ?? "").replace(
		/[&<>"']/g,
		(c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c],
	);
}

export function hostApi() {
	return typeof window !== "undefined" ? (window.__piWebUiHost ?? null) : null;
}

export function apiBase(pluginId) {
	return `/plugins-api/${pluginId}`;
}

export function formatBytes(bytes, decimals = 1) {
	const n = Number(bytes);
	if (!Number.isFinite(n) || n < 0) return "";
	if (n < 1024) return `${n} B`;
	if (n < 1024 * 1024) return `${(n / 1024).toFixed(decimals)} KB`;
	if (n < 1024 * 1024 * 1024) return `${(n / (1024 * 1024)).toFixed(decimals)} MB`;
	return `${(n / (1024 * 1024 * 1024)).toFixed(decimals)} GB`;
}

export function withTimeout(promise, timeoutMs, errorMsg = "Operation timed out") {
	return Promise.race([promise, new Promise((_, reject) => setTimeout(() => reject(new Error(errorMsg)), timeoutMs))]);
}

export function uuid() {
	if (typeof crypto !== "undefined" && typeof crypto.randomUUID === "function") {
		return crypto.randomUUID();
	}
	return "xxxxxxxx-xxxx-4xxx-yxxx-xxxxxxxxxxxx".replace(/[xy]/g, (c) => {
		const r = (Math.random() * 16) | 0;
		const v = c === "x" ? r : (r & 0x3) | 0x8;
		return v.toString(16);
	});
}

export function normalizeRel(p) {
	return String(p ?? "")
		.replace(/\\/g, "/")
		.replace(/^\.?\/+/, "")
		.replace(/\/+$/, "");
}

export function attachShadowRoot(hostEl, customCss = "") {
	let shadow = hostEl.shadowRoot;
	if (!shadow) {
		try {
			shadow = hostEl.attachShadow({ mode: "open" });
		} catch {
			shadow = hostEl.shadowRoot;
		}
	}
	if (!shadow) return hostEl;

	shadow.replaceChildren();
	const style = document.createElement("style");
	style.textContent = `
		:host {
			display: block;
			width: 100%;
			height: 100%;
			box-sizing: border-box;
			color: var(--text, inherit);
			font-family: inherit;
			font-size: var(--text-base, 13.5px);
			line-height: 1.5;
		}
		*, *::before, *::after {
			box-sizing: inherit;
		}
		${customCss}
	`;
	shadow.appendChild(style);
	return shadow;
}

export function mountIsolated(container, mountFn, customCss = "") {
	const shadow = attachShadowRoot(container, customCss);
	const inner = document.createElement("div");
	inner.className = "plugin-isolated-body";
	inner.style.cssText = "width:100%;height:100%;display:flex;flex-direction:column;";
	shadow.appendChild(inner);

	const cleanup = mountFn(inner);
	return () => {
		if (typeof cleanup === "function") {
			try {
				cleanup();
			} catch {}
		}
		inner.replaceChildren();
		shadow.replaceChildren();
	};
}

const DEFAULT_CHUNK_LIMIT = 3800;
const CODE_FENCE_OPEN = /^( {0,3})(`{3,}|~{3,})(.*)$/;

export function safeSliceIndex(value, limit) {
	let index = Math.min(limit, value.length);
	if (index <= 0) return 0;
	const before = value.charCodeAt(index - 1);
	const after = value.charCodeAt(index);
	if (before >= 0xd800 && before <= 0xdbff && after >= 0xdc00 && after <= 0xdfff) {
		index -= 1;
	}
	return Math.max(1, index);
}

function openingFence(line) {
	const normalized = line.endsWith("\r") ? line.slice(0, -1) : line;
	const match = CODE_FENCE_OPEN.exec(normalized);
	if (!match) return null;
	if (match[2][0] === "`" && match[3].includes("`")) return null;
	return { delimiter: match[2], info: match[3], indent: match[1].length };
}

function closesFence(line, opening) {
	const match = /^ {0,3}(`{3,}|~{3,})[ \t]*$/.exec(line);
	return Boolean(match && match[1][0] === opening.delimiter[0] && match[1].length >= opening.delimiter.length);
}

function splitRawText(text, limit) {
	if (text.length <= limit) return [text];
	const parts = [];
	let remaining = text;
	while (remaining.length > limit) {
		let index = safeSliceIndex(remaining, limit);
		const newline = remaining.lastIndexOf("\n", index - 1);
		if (newline >= 0 && newline >= Math.floor(limit * 0.4)) {
			index = newline + 1;
		}
		parts.push(remaining.slice(0, index));
		remaining = remaining.slice(index);
	}
	if (remaining || parts.length === 0) parts.push(remaining);
	return parts;
}

export function chunkMarkdownText(text, limit = DEFAULT_CHUNK_LIMIT) {
	const raw = String(text ?? "").trim();
	if (!raw) return [];
	const bound = Math.max(50, Number(limit) || DEFAULT_CHUNK_LIMIT);
	if (raw.length <= bound) return [raw];

	const lines = raw.split("\n");
	const chunks = [];
	let currentLines = [];
	let currentLen = 0;
	let activeFence = null;

	function flushChunk() {
		if (currentLines.length === 0) return;
		if (activeFence) {
			currentLines.push(activeFence.delimiter);
			chunks.push(currentLines.join("\n"));
			currentLines = [`${activeFence.delimiter}${activeFence.info}`];
			currentLen = currentLines[0].length + 1;
		} else {
			chunks.push(currentLines.join("\n"));
			currentLines = [];
			currentLen = 0;
		}
	}

	for (let i = 0; i < lines.length; i++) {
		const line = lines[i];
		const lineLen = line.length + 1;

		if (activeFence) {
			if (closesFence(line, activeFence)) {
				activeFence = null;
			}
		} else {
			const open = openingFence(line);
			if (open) {
				activeFence = open;
			}
		}

		if (currentLen + lineLen > bound) {
			if (currentLines.length === 0) {
				const parts = splitRawText(line, bound - (activeFence ? 20 : 0));
				for (let p = 0; p < parts.length; p++) {
					currentLines.push(parts[p]);
					if (p < parts.length - 1) flushChunk();
				}
				currentLen = currentLines.join("\n").length + 1;
				continue;
			}

			flushChunk();
		}

		currentLines.push(line);
		currentLen += lineLen;
	}

	if (currentLines.length > 0) {
		chunks.push(currentLines.join("\n"));
	}

	return chunks;
}
