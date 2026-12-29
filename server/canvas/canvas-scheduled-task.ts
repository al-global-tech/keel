import { existsSync } from "node:fs";
import { join } from "node:path";
import type { SchedulerTask, SchedulerExecutorResult } from "../scheduler-tasks.js";
import type { CanvasOrchestrator } from "./canvas-orchestrator.js";
import { isSafeGraphId, loadCanvasGraph } from "./canvas-store.js";
import { assertCanvasGraph } from "./canvas-validation.js";

export function loadScheduledCanvas(dataDir: string, graphId: string) {
	if (!isSafeGraphId(graphId)) throw new Error("Invalid canvas graph id");
	if (!existsSync(join(dataDir, "canvas", `${graphId}.json`))) throw new Error(`Canvas graph not found: ${graphId}`);
	const graph = loadCanvasGraph(dataDir, graphId);
	assertCanvasGraph(graph);
	if (graph.id !== graphId) throw new Error("Canvas graph id mismatch");
	return graph;
}

export function validateScheduledCanvas(dataDir: string, task: SchedulerTask): void {
	if (task.target === "canvas") loadScheduledCanvas(dataDir, task.graphId ?? "");
}

export async function executeScheduledCanvas(
	dataDir: string,
	orchestrator: Pick<CanvasOrchestrator, "runAll" | "stopAll">,
	task: SchedulerTask,

	opts: { signal?: AbortSignal } = {},
): Promise<SchedulerExecutorResult> {
	const graphId = task.graphId ?? "";
	const signal = opts.signal;
	if (signal?.aborted) return { ok: false, graphId, error: "任务已中止" };

	const onAbort = (): void => {
		try {
			orchestrator.stopAll(graphId);
		} catch {}
	};
	signal?.addEventListener("abort", onAbort, { once: true });
	let runId: string | undefined;
	try {
		const graph = loadScheduledCanvas(dataDir, graphId);

		await orchestrator.runAll(graph, task.prompt || undefined, task.cwd, task.materials);
		runId = graph.run?.id;
		if (!runId) throw new Error("Canvas run did not start");
		const current = loadScheduledCanvas(dataDir, graphId);
		if (current.run?.id !== runId) throw new Error("Canvas run was replaced before completion");
		return {
			ok: current.status === "completed",
			graphId,
			runId,
			...(current.status === "completed" ? {} : { error: current.run?.error || `Canvas run ${current.status}` }),
		};
	} catch (error) {
		return { ok: false, graphId, ...(runId ? { runId } : {}), error: (error as Error).message };
	} finally {
		signal?.removeEventListener("abort", onAbort);
	}
}
