import { resolve } from "node:path";
import { defineTool } from "@earendil-works/pi-coding-agent";
import { Type } from "typebox";
import { pick, type ServerLang } from "../../i18n.js";
import {
	applyHashlinePatch,
	formatHashlineHeader,
	globalSnapshotStore,
	type PatchApplyReport,
} from "../../hashline-engine.js";
import { PATCH_TOOL_NAME } from "../../tool-names.js";
import { isRemoteWorkspaceUri, restoreWorkspaceUriFromSessionDir } from "../../remote-workspace.js";

export interface PatchToolOptions {
	cwd: string;
	lang?: () => ServerLang;

	liveDiagnostics?: (absPath: string, cwd: string) => Promise<string | null>;
}

export function makePatchTool(options: PatchToolOptions) {
	const cwd = options.cwd;
	const getLang = options.lang ?? (() => "en");
	const liveDiagnostics = options.liveDiagnostics;

	return defineTool({
		name: PATCH_TOOL_NAME,
		promptSnippet: "apply content-hashed, line-anchored patches to files",
		label: "Apply Hashline patch",
		description: `Apply content-hashed, line-anchored patches to workspace files — prevents stale edits, line drift, and indentation hallucination.
Each file section starts with \`[path#TAG]\` (or \`[path]\` if the hash is unknown yet). Operations:
- \`PUT N.=M:\` replace lines N..M (inclusive) with the following \`+TEXT\` lines.
- \`PUT N*:\` replace the syntactic block starting at line N (closing brace/indent auto-resolved).
- \`PUT <N:\` / \`PUT >N:\` insert before / after line N (\`<1\` = head, \`>$\` = end).
- \`CUT N.=M [@name]\` / \`CUT N* [@name]\` delete lines into a register; \`PUT <N @name\` / \`PUT >N @name\` paste it.
- \`REM\` delete file; \`MV dest/path\` move/rename.
- Create a file: bare \`[path]\` header (no tag) on a nonexistent path + \`PUT <1:\` / \`PUT >$:\` \`+TEXT\` content.
- Body rows under \`:\` headers MUST start with \`+\` (\`+\` alone = blank line). Divergence triggers a 3-way merge.
Success returns the next anchor tag and live LSP diagnostics.`,
		parameters: Type.Object({
			patch: Type.String(),
			timeout: Type.Optional(Type.Number({ description: "Seconds" })),
		}),
		async execute(_callId, params: { patch: string; timeout?: number }) {
			const L = getLang();
			if (isRemoteWorkspaceUri(restoreWorkspaceUriFromSessionDir(cwd))) {
				return {
					content: [
						{
							type: "text" as const,
							text: pick(
								L,
								"错误：远程 SSH 工作区不支持 patch 工具，请改用 edit 或 write 工具。",
								"Error: patch is not supported on remote SSH workspaces; use edit or write instead.",
							),
						},
					],
					details: {
						ok: false,
						summary: "Unsupported on remote SSH workspace",
						results: [],
					} as PatchApplyReport,
				};
			}
			const patchText = typeof params?.patch === "string" ? params.patch : "";
			if (!patchText.trim()) {
				const emptyReport: PatchApplyReport = {
					ok: false,
					summary: "Empty patch text provided.",
					results: [],
					error: "Empty patch",
				};
				return {
					content: [
						{
							type: "text" as const,
							text: pick(L, "错误：未提供任何 patch 补丁内容。", "Error: No patch content provided."),
						},
					],
					details: emptyReport,
				};
			}

			const timeoutSec = params.timeout ? Math.min(Math.max(1, params.timeout), 300) : null;

			const finish = async () => {
				const report = applyHashlinePatch(patchText, {
					cwd,
					snapshotStore: globalSnapshotStore,
				});

				if (!report.ok) {
					return {
						content: [
							{
								type: "text" as const,
								text: pick(L, `补丁应用失败：\n${report.summary}`, `Patch Failed:\n${report.summary}`),
							},
						],
						details: report,
					};
				}

				const textOutput = [report.summary];
				for (const r of report.results) {
					if (r.op !== "deleted" && r.newHash) {
						const targetPath = r.newPath || r.filePath;
						textOutput.push(
							pick(
								L,
								`\n${targetPath} 的下一处编辑锚点：\`${formatHashlineHeader(targetPath, r.newHash)}\``,
								`\nNext edit anchor for ${targetPath}: \`${formatHashlineHeader(targetPath, r.newHash)}\``,
							),
						);

						try {
							const fullPath = resolve(cwd, targetPath);
							const diags = liveDiagnostics ? await liveDiagnostics(fullPath, cwd) : null;
							if (diags) {
								textOutput.push(
									pick(
										L,
										`\n${targetPath} 的实时 LSP 诊断：\n${diags}`,
										`\nLive LSP diagnostics for ${targetPath}:\n${diags}`,
									),
								);
							}
						} catch {}
					}
				}

				return {
					content: [{ type: "text" as const, text: textOutput.join("\n") }],
					details: report,
				};
			};

			if (!timeoutSec) return finish();

			const timeoutReply = {
				content: [
					{
						type: "text" as const,
						text: pick(
							L,
							`补丁执行超时（${timeoutSec}s）。补丁可能已部分应用，请检查目标文件后重试。`,
							`Patch execution timed out (${timeoutSec}s). The patch may have been partially applied; check the target files and retry.`,
						),
					},
				],
				details: {
					ok: false,
					summary: `Execution timed out after ${timeoutSec}s`,
					results: [],
					error: "timeout",
				} satisfies PatchApplyReport,
			};
			let timer: ReturnType<typeof setTimeout> | undefined;
			try {
				return await Promise.race([
					finish(),
					new Promise<typeof timeoutReply>((resolveTimeout) => {
						timer = setTimeout(() => resolveTimeout(timeoutReply), timeoutSec * 1000);
					}),
				]);
			} finally {
				clearTimeout(timer);
			}
		},
	});
}
