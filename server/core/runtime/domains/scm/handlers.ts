import type { TransportPort } from "../../contracts/ports.js";
import { SCM_COMMITMSG_UNWIRED, type ScmCommitMessagePort, type ScmCommitMessageResult } from "../../contracts/scm.js";
import type { ServerMessage } from "../../../../../shared/protocol.js";

export interface ScmHandlersOptions {

	scm?: () => ScmCommitMessagePort | undefined;
	transport: TransportPort;

	cwd: () => string;
}

export interface ScmHandlers {
	scmGenCommitMessage(reqId: number): Promise<void>;
}

export function createScmHandlers(options: ScmHandlersOptions): ScmHandlers {

	const port = (what: string): ScmCommitMessagePort | undefined => {
		const target = options.scm?.();
		if (!target) console.warn(`[core] ${what}: ${SCM_COMMITMSG_UNWIRED}`);
		return target;
	};
	const send = (msg: ServerMessage): void => {
		if (options.transport.isClosed()) return;
		options.transport.send(msg);
	};
	const generate = async (reqId: number): Promise<void> => {
		let result: ScmCommitMessageResult;
		const target = port("scmGenCommitMessage");
		if (!target) {
			result = { ok: false, error: SCM_COMMITMSG_UNWIRED };
		} else {
			try {
				result = await target.generateCommitMessage({ cwd: options.cwd() });
			} catch (error) {
				result = { ok: false, error: error instanceof Error ? error.message : String(error) };
			}
		}
		send({ type: "scm_data", reqId, kind: "commitmsg", ...result });
	};

	return {

		scmGenCommitMessage(reqId: number): Promise<void> {
			return generate(reqId);
		},
	};
}
