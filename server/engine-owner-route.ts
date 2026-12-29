import type { EngineService } from "./engine-service.js";
import type { EngineId } from "../shared/protocol.js";

export interface EngineHolder {
	engine: EngineId;
	service: EngineService;
}

export type OwnerCapability =
	"takeOverConversation" | "peekElsewhereQuestion" | "answerElsewhereQuestion" | "navigateQuestion";

export type OwnerRoute =
	| { kind: "ok"; holder: EngineHolder }

	| { kind: "no-owner" }

	| { kind: "unsupported"; holder: EngineHolder }

	| { kind: "target-detached"; holder: EngineHolder };

export function findEngineHoldingClient(
	holders: readonly EngineHolder[],
	clientId: string,
	convId?: string,
): EngineHolder | undefined {
	if (!clientId) return undefined;
	if (convId) {
		for (const holder of holders) {
			try {
				if (holder.service.holdsConversation?.(clientId, convId)) return holder;
			} catch {}
		}
	}
	for (const holder of holders) {
		try {
			if (holder.service.get(clientId)) return holder;
		} catch {}
	}
	return undefined;
}

export function resolveOwnerRoute(
	holders: readonly EngineHolder[],
	ownerId: string,
	targetId: string,
	capability: OwnerCapability,
	convId?: string,
): OwnerRoute {
	const holder = findEngineHoldingClient(holders, ownerId, convId);
	if (!holder) return { kind: "no-owner" };
	if (typeof holder.service[capability] !== "function") return { kind: "unsupported", holder };
	if (targetId !== ownerId && !findEngineHoldingClient([holder], targetId)) {
		return { kind: "target-detached", holder };
	}
	return { kind: "ok", holder };
}
