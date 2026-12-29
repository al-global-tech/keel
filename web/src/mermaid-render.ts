import { currentThemeScheme } from "./theme";
import { parseMermaidSvgSize, preserveMermaidSvgWidth, type DiagramSize } from "./components/mermaid";

export interface MermaidRender {

	svg: string;

	size: DiagramSize | null;

	dark: boolean;
}

type MermaidApi = (typeof import("mermaid"))["default"];

let engine: Promise<MermaidApi> | null = null;

function loadEngine(): Promise<MermaidApi> {
	engine ??= import("mermaid").then((mod) => mod.default);
	return engine;
}

function cssVar(name: string, fallback: string): string {
	return getComputedStyle(document.documentElement).getPropertyValue(name).trim() || fallback;
}

function diagramFontSize(): number {
	const size = Number.parseFloat(cssVar("--mermaid-font-size", "12px"));
	return Number.isFinite(size) && size > 0 ? size : 12;
}

function themeVariables(dark: boolean, fontSize: number): Record<string, string> {
	return dark
		? {
				background: cssVar("--bg-elev2", "#1a1d26"),
				primaryColor: cssVar("--bg-elev", "#14161c"),
				primaryBorderColor: cssVar("--border", "#262a35"),
				lineColor: cssVar("--text-dim", "#9aa1b4"),
				textColor: cssVar("--text", "#e6e8ef"),
				primaryTextColor: cssVar("--text", "#e6e8ef"),
				nodeBorder: cssVar("--accent", "#8b5cf6"),
				labelBackground: cssVar("--bg", "#0d0e12"),
				fontFamily: cssVar("--mono", "monospace"),
				fontSize: `${fontSize}px`,
			}
		: {
				background: cssVar("--bg", "#ffffff"),
				primaryColor: cssVar("--bg-elev2", "#f6f8fa"),
				primaryBorderColor: cssVar("--border", "#d0d7de"),
				lineColor: cssVar("--text-dim", "#59636e"),
				textColor: cssVar("--text", "#1f2328"),
				primaryTextColor: cssVar("--text", "#1f2328"),
				nodeBorder: cssVar("--accent", "#0969da"),
				labelBackground: cssVar("--bg", "#ffffff"),
				fontFamily: cssVar("--mono", "monospace"),
				fontSize: `${fontSize}px`,
			};
}

let renderSeq = 0;
let renderQueue: Promise<unknown> = Promise.resolve();

export function renderMermaidDiagram(code: string): Promise<MermaidRender> {
	const job: Promise<MermaidRender> = renderQueue.then(async () => {
		const mermaid = await loadEngine();
		const dark = currentThemeScheme() === "dark";
		const fontSize = diagramFontSize();
		mermaid.initialize({
			startOnLoad: false,
			securityLevel: "strict",
			theme: dark ? "dark" : "base",
			fontSize,
			sequence: { actorFontSize: fontSize, messageFontSize: fontSize, noteFontSize: fontSize },
			gantt: { fontSize, sectionFontSize: fontSize },
			themeVariables: themeVariables(dark, fontSize),
		});

		const renderId = `mermaid-${++renderSeq}-${Date.now().toString(36)}`;

		const holder = document.createElement("div");
		holder.style.position = "absolute";
		holder.style.left = "-99999px";
		holder.style.width = "1000px";
		holder.dataset.mermaidRender = renderId;
		document.body.appendChild(holder);
		try {
			const { svg } = await mermaid.render(renderId, code, holder);
			const sized = preserveMermaidSvgWidth(svg);
			return { svg: sized, size: parseMermaidSvgSize(sized), dark };
		} finally {
			holder.remove();
		}
	});
	renderQueue = job.then(
		() => undefined,
		() => undefined,
	);
	return job;
}

export function downloadDiagramSvg(svg: string, name = "diagram.svg"): void {
	const blob = new Blob([svg], { type: "image/svg+xml;charset=utf-8" });
	const url = URL.createObjectURL(blob);
	const link = document.createElement("a");
	link.href = url;
	link.download = name;
	link.click();
	setTimeout(() => URL.revokeObjectURL(url), 5000);
}
