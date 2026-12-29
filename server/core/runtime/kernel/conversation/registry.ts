import type { ConversationId, SessionFile } from "../../contracts/ids.js";
import { acceptsTurns } from "./phase.js";
import type { ConversationMeta, ConversationPhase } from "./types.js";

export class ConversationRegistryError extends Error {
	constructor(message: string) {
		super(message);
		this.name = "ConversationRegistryError";
	}
}

export interface ConversationRegistryOptions<T> {

	isLive?(conv: T): boolean;
}

function defaultIsLive(conv: { phase?: unknown }): boolean {
	return typeof conv.phase === "string" ? acceptsTurns(conv.phase as ConversationPhase) : true;
}

export class ConversationRegistry<T extends { meta: ConversationMeta }> {
	private readonly byId = new Map<ConversationId, T>();
	private readonly sessionFileIndex = new Map<SessionFile, ConversationId>();
	private readonly isLive: (conv: T) => boolean;
	private active = "";

	constructor(options: ConversationRegistryOptions<T> = {}) {
		this.isLive = options.isLive ?? (defaultIsLive as (conv: T) => boolean);
	}

	add(conv: T): T {
		const id = conv.meta.id;
		if (!id) throw new ConversationRegistryError("conversation id is required");
		if (this.byId.has(id)) throw new ConversationRegistryError(`conversation ${id} already registered`);

		const file = conv.meta.sessionFile;
		const holder = file ? this.byId.get(this.sessionFileIndex.get(file) ?? "") : undefined;
		if (file && holder && holder.meta.id !== id && this.isLive(holder)) {
			throw new ConversationRegistryError(`session file ${file} is already held by conversation ${holder.meta.id}`);
		}
		this.byId.set(id, conv);
		if (file) this.bindSessionFile(id, file);
		return conv;
	}

	get(id: ConversationId): T | undefined {
		return this.byId.get(id);
	}

	require(id: ConversationId): T {
		const conv = this.byId.get(id);
		if (!conv) throw new ConversationRegistryError(`conversation ${id} is not registered`);
		return conv;
	}

	has(id: ConversationId): boolean {
		return this.byId.has(id);
	}

	remove(id: ConversationId): T | undefined {
		const conv = this.byId.get(id);
		if (!conv) return undefined;
		this.byId.delete(id);
		if (conv.meta.sessionFile && this.sessionFileIndex.get(conv.meta.sessionFile) === id) {
			this.sessionFileIndex.delete(conv.meta.sessionFile);
		}
		if (this.active === id) this.active = "";
		return conv;
	}

	activate(id: ConversationId): T {
		const conv = this.require(id);
		this.active = id;
		return conv;
	}

	clearActive(): void {
		this.active = "";
	}

	activeId(): ConversationId | "" {
		return this.active;
	}

	activeConv(): T | undefined {
		return this.active ? this.byId.get(this.active) : undefined;
	}

	bindSessionFile(id: ConversationId, file: SessionFile): ConversationId | undefined {
		const prev = this.sessionFileIndex.get(file);
		let displaced: ConversationId | undefined;
		if (prev && prev !== id) {
			const previous = this.byId.get(prev);
			if (previous && previous.meta.sessionFile === file) delete previous.meta.sessionFile;
			displaced = prev;
		}
		this.sessionFileIndex.set(file, id);
		const conv = this.byId.get(id);
		if (conv) conv.meta.sessionFile = file;
		return displaced;
	}

	unbindSessionFile(id: ConversationId): void {
		const conv = this.byId.get(id);
		const file = conv?.meta.sessionFile;
		if (conv) delete conv.meta.sessionFile;
		if (file && this.sessionFileIndex.get(file) === id) this.sessionFileIndex.delete(file);
	}

	bySessionFile(file: SessionFile): T | undefined {
		const id = this.sessionFileIndex.get(file);
		return id ? this.byId.get(id) : undefined;
	}

	list(): readonly T[] {
		return [...this.byId.values()];
	}

	size(): number {
		return this.byId.size;
	}
}
