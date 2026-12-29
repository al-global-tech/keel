import { isInsideRoots } from "../../path-boundary.js";

export type SandboxLifecycleAction = "reset" | "apply" | "destroy";

export interface SandboxOwnerFact {
	conversationId: string;
	cwd: string;
}

export interface SandboxPlanInput {
	action: SandboxLifecycleAction;

	sandboxPath: string;

	owners: readonly SandboxOwnerFact[];

	fallbackPath: string;

	isInside?(target: string, root: string): boolean;
}

export interface SandboxPlan {

	moves: readonly { conversationId: string; to: string }[];

	restoreTo?: string;
}

export function planSandboxLifecycle(input: SandboxPlanInput): SandboxPlan {
	const isInside = input.isInside ?? ((target: string, root: string) => isInsideRoots(target, [root]));
	const moves: { conversationId: string; to: string }[] = [];
	for (const owner of input.owners) {
		if (!owner.cwd || !isInside(owner.cwd, input.sandboxPath)) continue;
		moves.push({ conversationId: owner.conversationId, to: input.fallbackPath });
	}

	return input.action === "destroy" ? { moves } : { moves, restoreTo: input.sandboxPath };
}
