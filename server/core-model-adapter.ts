import { join } from "node:path";
import { ModelRuntime as SdkModelRuntime, type ModelRuntime } from "@earendil-works/pi-coding-agent";
import { ModelAdminService } from "./model-admin.js";
import type { ModelAdminPort } from "./core/runtime/contracts/model-admin.js";
import type { ServerMessage } from "../shared/protocol.js";

export interface CoreModelAdminSinks {

	emit(msg: ServerMessage): void;
	flushSnapshot(): void;
	isDisposed(): boolean;
	pushModels(): Promise<void>;
}

interface ModelRuntimeWarmup {
	ready: Promise<void>;
	current(): ModelRuntime | undefined;
	invalidate(): void;
}

function warmupModelRuntime(agentDir: string): ModelRuntimeWarmup {
	let runtime: ModelRuntime | undefined;
	let inflight: Promise<void> | undefined;
	const start = (): Promise<void> => {
		inflight ??= SdkModelRuntime.create({
			authPath: join(agentDir, "auth.json"),
			modelsPath: join(agentDir, "models.json"),
		}).then(
			(created) => {
				runtime = created;
			},
			() => {
				runtime = undefined;
			},
		);
		return inflight;
	};
	return {
		ready: start(),
		current: () => runtime,

		invalidate: () => {
			inflight = undefined;
			void start();
		},
	};
}

function warmGate<T extends object>(port: T, warmup: ModelRuntimeWarmup): T {
	return new Proxy(port, {
		get(target, prop, receiver) {
			const value = Reflect.get(target, prop, receiver) as unknown;
			if (typeof value !== "function") return value;
			const fn = value as (...args: unknown[]) => unknown;
			if (fn.constructor?.name !== "AsyncFunction") return fn.bind(target);
			return async (...args: unknown[]) => {
				await warmup.ready;
				return fn.apply(target, args);
			};
		},
	});
}

export function createCoreModelAdmin(
	options: { agentDir: string; extraProviderIds?: () => readonly string[] } & CoreModelAdminSinks,
): ModelAdminPort {
	const warmup = warmupModelRuntime(options.agentDir);
	const service = new ModelAdminService({
		agentDir: options.agentDir,
		emit: (msg) => options.emit(msg),
		flushSnapshot: () => options.flushSnapshot(),
		isDisposed: () => options.isDisposed(),
		...(options.extraProviderIds ? { extraProviderIds: options.extraProviderIds } : {}),
		modelRuntime: () => {
			const runtime = warmup.current();

			if (!runtime) throw new Error("模型运行时尚未就绪，请稍后重试 / Model runtime is not ready yet");
			return runtime;
		},
		pushModels: () => options.pushModels(),
		invalidatePiConfig: () => warmup.invalidate(),
	});
	return warmGate(service, warmup);
}
