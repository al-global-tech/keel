import type { Dispatch } from "react";
import { Scope, type DisposeReason } from "../../../../../shared/scope.js";
import type { ServerMessage } from "../../../types";
import type { Action } from "../types";
import { NAV_CATALOG, terminalPhaseOf, type NavKind, type NavSpec } from "./catalog";

export type NavOutcome = "done" | "failed" | "timeout" | "aborted" | "superseded";

export interface NavOutcomeRecord {
	kind: NavKind;
	outcome: NavOutcome;
	at: number;

	error?: string;
}

export interface NavigationOpsDeps {
	dispatch: Dispatch<Action>;
	now?: () => number;
}

const DONE_GRACE_MS = 180;

type Flight = {
	spec: NavSpec;
	scope: Scope;

	resultOk?: boolean;

	landedSeen?: boolean;
};

export class NavigationOps {

	readonly scope: Scope;
	private readonly dispatch: Dispatch<Action>;
	private readonly now: () => number;
	private readonly graceTimers: Scope;
	private op: Flight | null = null;

	private generation = 0;
	private last: NavOutcomeRecord | null = null;

	constructor(deps: NavigationOpsDeps) {
		this.dispatch = deps.dispatch;
		this.now = deps.now ?? Date.now;
		this.scope = new Scope(undefined, "navigation-ops");
		this.graceTimers = this.scope.derive("grace");
	}

	get active(): NavSpec | null {
		return this.op?.spec ?? null;
	}

	get lastOutcome(): NavOutcomeRecord | null {
		return this.last;
	}

	start(input: {
		kind: NavKind;
		target?: string;
		baseline: NavSpec["baseline"];
		retry?: () => void;
		requestId?: string;
		targetKey?: NavSpec["targetKey"];
	}): void {
		if (this.scope.disposed) return;

		if (this.op) this.settle(this.op, "superseded");
		const spec: NavSpec = {
			kind: input.kind,
			target: input.target ?? "",
			baseline: { ...input.baseline },
			...(input.retry ? { retry: input.retry } : {}),
			...(input.requestId ? { requestId: input.requestId } : {}),
			...(input.targetKey ? { targetKey: input.targetKey } : {}),
		};
		const entry = NAV_CATALOG[spec.kind];
		const scope = this.scope.derive(`op:${spec.kind}`);
		const generation = ++this.generation;
		const flight: Flight = { spec, scope };
		this.op = flight;
		this.dispatch({
			type: "transition_start",
			kind: spec.kind === "open_session" ? "session" : spec.kind,
			target: spec.target || (spec.kind === "open_session" ? (spec.targetKey?.id ?? "") : spec.target),
			progress: entry.start.progress,
			textKey: entry.start.textKey,
			...(spec.kind === "cwd" && spec.target ? { textVars: { path: spec.target } } : {}),
		});

		this.installJudges(flight);

		scope.setInterval(() => {
			if (this.generation === generation) this.dispatch({ type: "transition_tick" });
		}, 160);

		scope.setTimeout(() => this.settle(flight, "timeout"), entry.deadlineMs);
	}

	noteFrame(msg: ServerMessage): void {
		const current = this.op;
		if (!current) return;
		const decided = current.scope.bail<NavOutcome>("frame", msg);
		if (decided) {
			this.settle(current, decided, msg);
			return;
		}

		if (msg.type === "transition_progress" && NAV_CATALOG[current.spec.kind].mine(current.spec, msg))
			this.dispatch({ type: "transition_progress", msg });
	}

	noteConnection(open: boolean): void {
		if (open) return;
		if (this.op) this.settle(this.op, "aborted");
	}

	dispose(reason: DisposeReason = "unmounted"): void {
		if (this.op) this.settle(this.op, "aborted");
		this.scope.dispose(reason);
	}

	private settle(op: Flight, outcome: NavOutcome, frame?: ServerMessage): void {
		if (this.op !== op) {

			op.scope.dispose(outcome);
			return;
		}
		this.op = null;
		const error = outcome === "failed" && frame && frame.type === "session_command_result" ? frame.error : undefined;
		this.last = { kind: op.spec.kind, outcome, at: this.now(), ...(error ? { error } : {}) };
		const doneFrame = frame && frame.type === "transition_progress" && terminalPhaseOf(frame) === "done" ? frame : null;
		if (doneFrame) {

			this.dispatch({ type: "transition_progress", msg: doneFrame });
			const generation = this.generation;
			this.graceTimers.setTimeout(() => {
				if (this.generation === generation) this.dispatch({ type: "transition_clear" });
			}, DONE_GRACE_MS);
		} else {
			this.dispatch({ type: "transition_clear" });
		}
		op.scope.dispose(outcome);
	}

	private installJudges(flight: Flight): void {
		const { scope, spec } = flight;
		const entry = NAV_CATALOG[spec.kind];
		scope.on("frame", (frame) => {
			const msg = frame as ServerMessage;
			if (spec.kind === "open_session") {

				if (msg.type === "session_command_result" && msg.requestId === spec.requestId) {
					if (!msg.ok) return "failed" satisfies NavOutcome;
					flight.resultOk = true;
					return flight.landedSeen ? ("done" satisfies NavOutcome) : null;
				}
				if (msg.type === "snapshot" && entry.landed(spec, msg)) {
					flight.landedSeen = true;
					return flight.resultOk ? ("done" satisfies NavOutcome) : null;
				}
			} else if (entry.landed(spec, msg)) {
				return "done" satisfies NavOutcome;
			}
			const terminal = entry.mine(spec, msg) ? terminalPhaseOf(msg) : null;
			if (terminal === "done") return "done" satisfies NavOutcome;
			if (terminal === "error") return "failed" satisfies NavOutcome;

			if (msg.type === "new_chat_result" && msg.ok === false) return "failed" satisfies NavOutcome;

			if (msg.type === "notice" && (msg.level === "error" || msg.level === "warning"))
				return "failed" satisfies NavOutcome;
			return null;
		});
	}
}
