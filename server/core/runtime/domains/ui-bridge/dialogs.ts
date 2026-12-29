import type { ServerMessage } from "../../../../../shared/protocol.js";
import type { UiDialogKind, UiDialogOpenOptions, UiDialogSurface, UiDialogValue } from "../../contracts/ui-bridge.js";

export interface UiDialogTableOptions {

	emit(msg: ServerMessage): void;

	headless?: boolean;
}

interface PendingDialog {
	kind: UiDialogKind;
	resolve(value: UiDialogValue): void;
}

export class UiDialogTable implements UiDialogSurface {
	private seq = 0;
	private readonly entries = new Map<number, PendingDialog>();

	constructor(private readonly options: UiDialogTableOptions) {}

	open(
		kind: UiDialogKind,
		title: string,
		args: readonly unknown[],
		options: UiDialogOpenOptions = {},
	): Promise<UiDialogValue> {
		if (this.options.headless === true) return Promise.resolve(null);
		return new Promise<UiDialogValue>((resolve) => {
			const id = ++this.seq;
			this.entries.set(id, { kind, resolve });
			this.options.emit({
				type: "dialog",
				id,
				kind,
				title,
				args: [...args],
				...(options.code ? { code: options.code } : {}),
			});
		});
	}

	resolve(id: number, value: UiDialogValue): void {
		const entry = this.entries.get(id);
		if (!entry) return;
		this.entries.delete(id);
		entry.resolve(value);
		this.options.emit({ type: "dialog_closed", id });
	}

	cancelAll(): number {
		const ids = [...this.entries.keys()];
		for (const id of ids) this.resolve(id, null);
		return ids.length;
	}

	pending(): readonly { id: number; kind: UiDialogKind }[] {
		return [...this.entries].map(([id, entry]) => ({ id, kind: entry.kind }));
	}

	size(): number {
		return this.entries.size;
	}
}
