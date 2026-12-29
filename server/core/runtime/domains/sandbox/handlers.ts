import { homedir } from "node:os";
import { CoreEngineNotReadyError } from "../../contracts/core-engine-errors.js";
import type { WorkspacePort } from "../../contracts/files.js";
import type { SandboxLocated, SandboxPort } from "../../contracts/sandbox.js";
import { planSandboxLifecycle, type SandboxLifecycleAction, type SandboxOwnerFact } from "./lifecycle.js";

export interface SandboxOwners {

	facts(): readonly SandboxOwnerFact[];

	move(conversationId: string, to: string): Promise<void>;

	activeId?(): string | undefined;
}

export interface SandboxHandlersOptions {

	sandbox?: () => SandboxPort | undefined;

	workspace?: () => WorkspacePort | undefined;

	owners?: () => SandboxOwners | undefined;

	cwd?(): string;
}

export interface SandboxHandlers {
	createSandbox(opts: { name?: string; sourcePath?: string; ephemeral?: boolean }): Promise<void>;
	resetSandbox(path?: string): Promise<void>;
	persistSandbox(path?: string): Promise<void>;
	promoteSandbox(targetPath: string, path?: string, switchToTarget?: boolean): Promise<void>;
	diffSandbox(path?: string, requestId?: string): Promise<void>;
	applySandboxToSource(path: string | undefined, expectedRevision: string): Promise<void>;
	destroySandbox(path: string): Promise<void>;
}

export function createSandboxHandlers(options: SandboxHandlersOptions): SandboxHandlers {
	const sandbox = (what: string): SandboxPort => {
		const port = options.sandbox?.();
		if (!port) throw new CoreEngineNotReadyError(what);
		return port;
	};
	const workspace = (what: string): WorkspacePort => {
		const port = options.workspace?.();
		if (!port) throw new CoreEngineNotReadyError(what);
		return port;
	};
	const here = (): string => options.cwd?.() ?? "";
	const target = (path?: string): string => path?.trim() || here();

	const withOwners = async (
		action: SandboxLifecycleAction,
		located: SandboxLocated | undefined,
		run: () => Promise<void>,
	): Promise<void> => {
		const owners = options.owners?.();
		if (!located || !owners) {
			await run();
			return;
		}
		const plan = planSandboxLifecycle({
			action,
			sandboxPath: located.path,
			owners: owners.facts(),
			fallbackPath: located.sourcePath?.trim() || homedir(),
		});
		for (const move of plan.moves) await owners.move(move.conversationId, move.to);
		await run();
		const back = plan.restoreTo;
		const activeId = owners.activeId?.();
		if (back && activeId && plan.moves.length > 0) await owners.move(activeId, back);
	};

	return {

		createSandbox(opts) {
			const port = sandbox("createSandbox");
			const target2 = workspace("createSandbox.setCwd");

			return port
				.create({ name: opts.name, sourcePath: opts.sourcePath, ephemeral: opts.ephemeral })
				.then(async (created) => {

					if (created.path) await target2.setCwd(created.path);
				});
		},

		resetSandbox(path?: string): Promise<void> {
			const port = sandbox("resetSandbox");
			return port.locate(target(path)).then((located) => withOwners("reset", located, () => port.reset(path)));
		},

		persistSandbox: (path) => sandbox("persistSandbox").persist(path),

		promoteSandbox(targetPath: string, path?: string, switchToTarget = true): Promise<void> {
			const port = sandbox("promoteSandbox");

			const dest = switchToTarget ? workspace("promoteSandbox.setCwd") : undefined;
			return port.promote(targetPath, path, switchToTarget).then(async (promoted) => {

				if (dest && promoted.targetPath) await dest.setCwd(promoted.targetPath);
			});
		},

		diffSandbox: (path, requestId) => sandbox("diffSandbox").diff(path, requestId),

		applySandboxToSource(path: string | undefined, expectedRevision: string): Promise<void> {
			const port = sandbox("applySandboxToSource");
			return port
				.locate(target(path))
				.then((located) => withOwners("apply", located, () => port.applyToSource(path, expectedRevision)));
		},

		destroySandbox(path: string): Promise<void> {
			const port = sandbox("destroySandbox");
			return port.locate(target(path)).then((located) => withOwners("destroy", located, () => port.destroy(path)));
		},
	};
}
