import type { SessionKey } from "../../../../shared/session.js";

export function keyStringOf(key: SessionKey): string {
	return `${key.engine}:${key.id}`;
}

function stripTrailingSlashes(value: string): string {
	let out = value;
	while (out.length > 1 && out.endsWith("/")) {

		if (/^[a-zA-Z]:\/$/.test(out)) break;
		out = out.slice(0, -1);
	}
	return out;
}

export function normalizeAlias(value: string): string {
	const trimmed = value.trim().replace(/\\/g, "/");
	const stripped = stripTrailingSlashes(trimmed);
	if (stripped.indexOf("/") !== -1 || /^[a-zA-Z]:($|\/)/.test(stripped)) {
		return stripped.toLowerCase();
	}
	return stripped;
}

interface AliasBinding {
	keyString: string;
}

export class AliasIndex {
	private readonly byKey = new Map<string, SessionKey>();
	private readonly byAlias = new Map<string, AliasBinding>();
	private readonly aliasesByKey = new Map<string, Set<string>>();

	register(key: SessionKey, aliases: readonly (string | undefined)[] = []): void {
		const ks = keyStringOf(key);
		this.byKey.set(ks, { engine: key.engine, id: key.id });
		const owned = this.aliasesByKey.get(ks) ?? new Set<string>();
		this.aliasesByKey.set(ks, owned);

		const all = [key.id, ...aliases];
		for (const raw of all) {
			if (raw === undefined) continue;
			const norm = normalizeAlias(raw);
			if (!norm) continue;
			const prev = this.byAlias.get(norm);
			if (prev && prev.keyString !== ks) {
				this.aliasesByKey.get(prev.keyString)?.delete(norm);
			}
			this.byAlias.set(norm, { keyString: ks });
			owned.add(norm);
		}
	}

	resolve(ref: { key?: SessionKey; alias?: string }): SessionKey | undefined {
		if (ref.key) {
			const direct = this.byKey.get(keyStringOf(ref.key));
			if (direct) return { ...direct };
			const aliasHit =
				(ref.alias !== undefined ? this.byAlias.get(normalizeAlias(ref.alias)) : undefined) ??
				this.byAlias.get(normalizeAlias(ref.key.id));
			if (aliasHit) {
				const canonical = this.byKey.get(aliasHit.keyString);
				if (canonical && canonical.engine === ref.key.engine) return { ...canonical };
			}

			return ref.key;
		}
		if (ref.alias !== undefined) {
			const hit = this.byAlias.get(normalizeAlias(ref.alias));
			const canonical = hit ? this.byKey.get(hit.keyString) : undefined;
			return canonical ? { ...canonical } : undefined;
		}
		return undefined;
	}

	unregisterKey(key: SessionKey): void {
		const ks = keyStringOf(key);
		this.byKey.delete(ks);
		const owned = this.aliasesByKey.get(ks);
		if (!owned) return;
		for (const norm of owned) {
			if (this.byAlias.get(norm)?.keyString === ks) {
				this.byAlias.delete(norm);
			}
		}
		this.aliasesByKey.delete(ks);
	}
}
