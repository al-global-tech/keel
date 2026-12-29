import { cp, mkdir, stat } from "node:fs/promises";
import { basename, extname, isAbsolute, join, resolve } from "node:path";
import { saveAttachment } from "./attachment-store.js";

export type MaterialKind = "file" | "image" | "dir" | "url";

export interface MaterialRef {
	kind: MaterialKind;

	ref: string;

	abs: string;
}

export interface MaterialCtx {

	cwd: string;
}

export const MATERIAL_LIMITS = {
	maxItems: 12,

	maxBlobBytes: 8 * 1024 * 1024,
} as const;

export type MaterialDropReason = "empty" | "invalid" | "duplicate" | "missing" | "over-cap";

export interface DroppedMaterial {
	value: string;
	reason: MaterialDropReason;
}

const IMAGE_EXT = new Set([".png", ".jpg", ".jpeg", ".gif", ".webp", ".bmp", ".svg", ".avif"]);

const URI_REF = /^[a-z][a-z0-9+.-]*:/i;

function isImagePath(p: string): boolean {
	return IMAGE_EXT.has(extname(p).toLowerCase());
}

function resolveRef(ref: string, ctx: MaterialCtx): string {
	return isAbsolute(ref) ? ref : resolve(ctx.cwd, ref);
}

export async function normalizeMaterials(
	raw: unknown,
	ctx: MaterialCtx,
): Promise<{ materials: MaterialRef[]; dropped: DroppedMaterial[] }> {
	const materials: MaterialRef[] = [];
	const dropped: DroppedMaterial[] = [];
	const seen = new Set<string>();
	const items: unknown[] = Array.isArray(raw) ? raw : [];

	for (const item of items) {
		if (typeof item !== "string") {
			dropped.push({ value: String(item), reason: "invalid" });
			continue;
		}
		const ref = item.trim();
		if (!ref) {
			dropped.push({ value: item, reason: "empty" });
			continue;
		}
		if (URI_REF.test(ref) && !ref.startsWith("file:")) {

			if (seen.has(ref)) {
				dropped.push({ value: ref, reason: "duplicate" });
				continue;
			}
			if (materials.length >= MATERIAL_LIMITS.maxItems) {
				dropped.push({ value: ref, reason: "over-cap" });
				continue;
			}
			seen.add(ref);
			materials.push({ kind: "url", ref, abs: ref });
			continue;
		}
		const abs = resolveRef(ref.startsWith("file:") ? ref.slice("file:".length) : ref, ctx);
		if (seen.has(abs)) {
			dropped.push({ value: ref, reason: "duplicate" });
			continue;
		}
		let kind: MaterialKind;
		try {
			const st = await stat(abs);
			kind = st.isDirectory() ? "dir" : isImagePath(abs) ? "image" : "file";
		} catch {
			dropped.push({ value: ref, reason: "missing" });
			continue;
		}
		if (materials.length >= MATERIAL_LIMITS.maxItems) {
			dropped.push({ value: ref, reason: "over-cap" });
			continue;
		}
		seen.add(abs);
		materials.push({ kind, ref, abs });
	}

	return { materials, dropped };
}

export function describeMaterials(materials: readonly MaterialRef[], lang = "zh"): string {
	if (materials.length === 0) return "";
	const zh = lang === "zh";
	if (materials.length <= 3) {
		return zh
			? `材料：${materials.map((m) => m.ref).join("、")}`
			: `Materials: ${materials.map((m) => m.ref).join(", ")}`;
	}
	const lines = materials.map((m) => `- ${m.kind}: ${m.ref}`);
	return zh
		? ["【材料（动手前先读，不要凭印象改）】", ...lines].join("\n")
		: ["[Materials — read them before acting; do not edit from memory]", ...lines].join("\n");
}

export interface DeliveryContext {

	vision: boolean;

	hasFs: boolean;
}

export interface DeliveryPlan {

	inline: MaterialRef[];

	pointers: MaterialRef[];

	degraded: Array<{ ref: string; reason: "no-vision" | "no-fs" }>;
}

export function planMaterialDelivery(materials: readonly MaterialRef[], ctx: DeliveryContext): DeliveryPlan {
	const plan: DeliveryPlan = { inline: [], pointers: [], degraded: [] };
	for (const m of materials) {

		if (ctx.hasFs) {
			plan.pointers.push(m);
			continue;
		}
		if (m.kind === "image" && !ctx.vision) plan.degraded.push({ ref: m.ref, reason: "no-vision" });
		else plan.inline.push(m);
	}
	return plan;
}

export const MATERIAL_STAGE_DIR = ".pi-materials";

export interface MaterialBlob {
	name?: string;
	mimeType?: string;

	data: string;
}

export interface PersistedMaterialBlobs {
	paths: string[];
	dropped: DroppedMaterial[];
}

export async function persistMaterialBlobs(raw: unknown): Promise<PersistedMaterialBlobs> {
	const paths: string[] = [];
	const dropped: DroppedMaterial[] = [];
	const items: unknown[] = Array.isArray(raw) ? raw : [];
	for (const item of items) {
		const blob = (item ?? {}) as Partial<MaterialBlob>;
		const data = typeof blob.data === "string" ? blob.data.trim() : "";
		if (!data) {
			dropped.push({ value: String(blob.name ?? "(blob)"), reason: "invalid" });
			continue;
		}
		if (Math.floor((data.length * 3) / 4) > MATERIAL_LIMITS.maxBlobBytes) {
			dropped.push({ value: String(blob.name ?? "(blob)"), reason: "over-cap" });
			continue;
		}
		try {
			const ext = extname(String(blob.name ?? "")) || undefined;
			const rec = await saveAttachment(
				Buffer.from(data, "base64"),
				String(blob.mimeType ?? "application/octet-stream"),
				ext,
			);
			if (!paths.includes(rec.filePath)) paths.push(rec.filePath);
		} catch (error) {
			console.warn(`[material] blob persist failed — ${error instanceof Error ? error.message : String(error)}`);
			dropped.push({ value: String(blob.name ?? "(blob)"), reason: "invalid" });
		}
	}
	return { paths, dropped };
}

export function mergeMaterialRefs(base: string[] | undefined, extra: readonly string[]): string[] | undefined {
	const out = [...(base ?? [])];
	for (const path of extra) if (path && !out.includes(path)) out.push(path);
	return out.length > 0 ? out : undefined;
}

export async function stageMaterials(
	materials: readonly MaterialRef[],
	targetCwd: string,
): Promise<{ staged: MaterialRef[]; failed: Array<{ ref: string; reason: string }> }> {
	const staged: MaterialRef[] = [];
	const failed: Array<{ ref: string; reason: string }> = [];
	const dir = join(targetCwd, MATERIAL_STAGE_DIR);
	for (const m of materials) {
		if (m.kind === "url" || isAbsolute(m.ref)) {
			staged.push(m);
			continue;
		}
		const dest = join(dir, basename(m.abs));
		try {
			await mkdir(dir, { recursive: true });

			await cp(m.abs, dest, { force: true, recursive: true });
			staged.push({ ...m, ref: join(MATERIAL_STAGE_DIR, basename(m.abs)).split("\\").join("/") });
		} catch (error) {
			failed.push({ ref: m.ref, reason: error instanceof Error ? error.message : String(error) });
		}
	}
	return { staged, failed };
}
