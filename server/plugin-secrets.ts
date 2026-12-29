import { createCipheriv, createDecipheriv, randomBytes } from "node:crypto";
import { existsSync, readFileSync } from "node:fs";
import { chmod as chmodAsync } from "node:fs/promises";
import { join } from "node:path";
import { writeAtomic } from "./atomic-file.js";
import { createSerializedJsonWriter, type SerializedJsonWriter } from "./serialized-json-writer.js";

export const SETTINGS_SECRETS_KEY = "__settingsSecrets";

const writers = new Map<string, SerializedJsonWriter>();
const queuedValues = new Map<string, unknown>();

const pendingCommits = new Set<Promise<unknown>>();

function trackCommit<T>(promise: Promise<T>): Promise<T> {
	pendingCommits.add(promise);
	const drop = (): void => {
		pendingCommits.delete(promise);
	};
	promise.then(drop, drop);
	return promise;
}

function writerFor(file: string): SerializedJsonWriter {
	let writer = writers.get(file);
	if (!writer) {
		writer = createSerializedJsonWriter(file, { indent: 0, label: file });
		writers.set(file, writer);
	}
	return writer;
}

export function commitJsonQueued(file: string, value: unknown): Promise<void> {
	const snapshot = JSON.parse(JSON.stringify(value ?? null)) as unknown;
	queuedValues.set(file, snapshot);
	const settled = writerFor(file).writeNow(snapshot);
	const clear = (): void => {
		if (queuedValues.get(file) === snapshot) queuedValues.delete(file);
	};
	settled.then(clear, clear);
	return settled;
}

export function readQueuedView<T>(file: string): T | undefined {
	const queued = queuedValues.get(file);
	return queued === undefined ? undefined : (JSON.parse(JSON.stringify(queued)) as T);
}

export async function flushQueuedJson(): Promise<void> {

	for (let round = 0; round < 8; round++) {
		const pending = [...pendingCommits];
		await Promise.all(pending.map((p) => p.catch(() => {})));
		await Promise.all([...writers.values()].map((writer) => writer.flush()));
		if (pendingCommits.size === 0) return;
	}
}

function keepCallable(promise: Promise<void>, label: string): Promise<void> {
	promise.catch((err: unknown) => console.error(`[plugin-secrets] ${label} 落盘失败：`, err));
	return promise;
}

interface SealedBlob {
	iv: string;
	tag: string;
	ct: string;
}
type SecretFile = { v: 1; items: Record<string, SealedBlob> };

interface SecretKey {
	key: Buffer;

	persist: Promise<void>;
}

function seal(key: Buffer, plaintext: string): SealedBlob {
	const iv = randomBytes(12);
	const cipher = createCipheriv("aes-256-gcm", key, iv);
	const ct = Buffer.concat([cipher.update(plaintext, "utf8"), cipher.final()]);
	return { iv: iv.toString("hex"), tag: cipher.getAuthTag().toString("hex"), ct: ct.toString("hex") };
}

function unseal(key: Buffer, blob: SealedBlob): string {
	const decipher = createDecipheriv("aes-256-gcm", key, Buffer.from(blob.iv, "hex"));
	decipher.setAuthTag(Buffer.from(blob.tag, "hex"));
	return Buffer.concat([decipher.update(Buffer.from(blob.ct, "hex")), decipher.final()]).toString("utf8");
}

function loadOrCreateKey(dataDir: string): SecretKey {
	const keyFile = join(dataDir, "secrets.key");
	try {
		if (existsSync(keyFile)) {
			const loaded = Buffer.from(readFileSync(keyFile, "utf8").trim(), "hex");
			if (loaded.length === 32) return { key: loaded, persist: Promise.resolve() };
			console.warn(`[secrets] ${keyFile} 长度异常（${loaded.length} 字节），重新生成密钥（旧机密将不可读）`);
		}
	} catch {}
	const key = randomBytes(32);
	const persist = (async (): Promise<void> => {
		await writeAtomic(keyFile, `${key.toString("hex")}\n`, { mode: 0o600 });
		try {
			await chmodAsync(keyFile, 0o600);
		} catch {}
	})();
	persist.catch((err: unknown) => console.error(`[secrets] 写入 ${keyFile} 失败：`, err));
	return { key, persist };
}

export class PluginSecrets {
	private readonly file: string;
	private readonly settingsFile: string;
	private readonly key: Buffer;
	private readonly keyPersist: Promise<void>;

	constructor(dataDir: string, stateDir: string) {
		this.file = join(stateDir, "secrets.bin");
		this.settingsFile = join(stateDir, "storage.json");
		const { key, persist } = PluginSecrets.keyFor(dataDir);
		this.key = key;
		this.keyPersist = persist;
	}
	private static keys = new Map<string, SecretKey>();
	static keyFor(dataDir: string): SecretKey {
		let entry = this.keys.get(dataDir);
		if (!entry) {
			entry = loadOrCreateKey(dataDir);
			this.keys.set(dataDir, entry);
		}
		return entry;
	}
	private load(): SecretFile {
		const queued = readQueuedView<SecretFile>(this.file);
		if (queued) return queued;
		try {
			const parsed = JSON.parse(readFileSync(this.file, "utf8")) as SecretFile;
			if (parsed?.v !== 1 || !parsed.items || typeof parsed.items !== "object" || Array.isArray(parsed.items))
				throw new Error("Invalid secrets file");
			return parsed;
		} catch (err) {
			if ((err as NodeJS.ErrnoException).code === "ENOENT") return { v: 1, items: {} };
			throw err;
		}
	}
	private storage(): Record<string, unknown> {
		const queued = readQueuedView<Record<string, unknown>>(this.settingsFile);
		if (queued) {
			if (!queued || typeof queued !== "object" || Array.isArray(queued)) throw new Error("Invalid plugin storage");
			return queued;
		}
		try {
			const parsed = JSON.parse(readFileSync(this.settingsFile, "utf8"));
			if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) throw new Error("Invalid plugin storage");
			return parsed;
		} catch (err) {
			if ((err as NodeJS.ErrnoException).code === "ENOENT") return {};
			throw err;
		}
	}

	private stage(file: string, value: unknown): () => void {
		const snapshot = JSON.parse(JSON.stringify(value ?? null)) as unknown;
		queuedValues.set(file, snapshot);
		return () => {
			if (queuedValues.get(file) === snapshot) queuedValues.delete(file);
		};
	}
	private async persistStaged(file: string, value: unknown, clear: () => void): Promise<void> {
		try {
			await this.keyPersist;
			await writerFor(file).writeNow(value);
		} finally {
			clear();
		}
	}
	commitSettings(settings: Record<string, unknown>, updates: Record<string, string>): Promise<void> {

		const run = trackCommit(
			(async (): Promise<void> => {
				const storage = this.storage();
				const items = { ...this.settingsItems(storage) };
				for (const [name, value] of Object.entries(updates)) items[name] = seal(this.key, value);
				const next = { ...storage, settings, [SETTINGS_SECRETS_KEY]: items };
				await this.persistStaged(this.settingsFile, next, this.stage(this.settingsFile, next));
			})(),
		);
		return keepCallable(run, `commitSettings(${this.settingsFile})`);
	}
	set(name: string, value: string): Promise<void> {
		if (!name) throw new Error("secrets.set: name must not be empty");
		if (name.startsWith("setting:")) {
			const storage = this.storage();
			return this.commitSettings((storage.settings ?? {}) as Record<string, unknown>, { [name]: value });
		}
		const store = this.load();
		const items = { ...store.items, [name]: seal(this.key, value) };
		const next: SecretFile = { v: 1, items };
		const clear = this.stage(this.file, next);
		return keepCallable(trackCommit(this.persistStaged(this.file, next, clear)), `set(${name})`);
	}
	private settingsItems(storage = this.storage()): Record<string, SealedBlob | null> {
		const items = storage[SETTINGS_SECRETS_KEY];
		if (items === undefined) return {};
		if (!items || typeof items !== "object" || Array.isArray(items))
			throw new Error("Invalid settings secrets metadata");
		return items as Record<string, SealedBlob | null>;
	}
	private items(): Record<string, SealedBlob | null> {
		let legacy: SecretFile["items"] = {};
		try {
			legacy = this.load().items;
		} catch {}
		return { ...legacy, ...this.settingsItems() };
	}
	get(name: string): string | undefined {
		const migrated = this.settingsItems();
		let blob: SealedBlob | null | undefined;
		if (migrated && Object.hasOwn(migrated, name)) blob = migrated[name];
		else {
			try {
				blob = this.load().items[name];
			} catch {
				return undefined;
			}
		}
		if (!blob) return undefined;
		try {
			return unseal(this.key, blob);
		} catch {
			return undefined;
		}
	}
	has(name: string): boolean {
		return this.get(name) !== undefined;
	}
	private async writeSecrets(store: SecretFile): Promise<void> {
		const clear = this.stage(this.file, store);
		await trackCommit(this.persistStaged(this.file, store, clear));
	}
	delete(name: string): Promise<void> {
		if (name.startsWith("setting:")) {
			const storage = this.storage();
			const next = { ...storage, [SETTINGS_SECRETS_KEY]: { ...this.settingsItems(storage), [name]: null } };
			return keepCallable(trackCommit(commitJsonQueued(this.settingsFile, next)), `delete(${name})`);
		}
		const store = this.load();
		if (!(name in store.items)) return Promise.resolve();
		delete store.items[name];
		return keepCallable(this.writeSecrets(store), `delete(${name})`);
	}
	list(): string[] {
		return Object.entries(this.items())
			.filter(([, value]) => !!value)
			.map(([name]) => name);
	}
	getAll(): Record<string, string> {
		const out: Record<string, string> = {};
		for (const name of this.list()) {
			const value = this.get(name);
			if (value !== undefined) out[name] = value;
		}
		return out;
	}
}
