import type { ExtensionFactory } from "@earendil-works/pi-coding-agent";

const UNSUPPORTED_KEYWORDS = new Set(["prefixItems", "unevaluatedProperties", "unevaluatedItems"]);

function isPlainObject(value: unknown): value is Record<string, unknown> {
	return typeof value === "object" && value !== null && !Array.isArray(value);
}

export function normalizeToolSchemaDialect(schema: unknown): unknown {
	if (Array.isArray(schema)) {
		let changed = false;
		const next = schema.map((entry) => {
			const normalized = normalizeToolSchemaDialect(entry);
			if (normalized !== entry) changed = true;
			return normalized;
		});
		return changed ? next : schema;
	}
	if (!isPlainObject(schema)) return schema;

	let changed = false;
	for (const key of Object.keys(schema)) {
		if (UNSUPPORTED_KEYWORDS.has(key)) {
			changed = true;
			break;
		}
	}

	const tupleItems = Array.isArray(schema.items) ? (schema.items as unknown[]) : undefined;
	const prefixItems = Array.isArray(schema.prefixItems) ? (schema.prefixItems as unknown[]) : undefined;
	if (tupleItems || prefixItems || "additionalItems" in schema) changed = true;

	if (!changed) {
		let deepChanged = false;
		const next: Record<string, unknown> = {};
		for (const [key, value] of Object.entries(schema)) {
			const normalized = normalizeToolSchemaDialect(value);
			if (normalized !== value) deepChanged = true;
			next[key] = normalized;
		}
		return deepChanged ? next : schema;
	}

	const next: Record<string, unknown> = {};
	for (const [key, value] of Object.entries(schema)) {
		if (UNSUPPORTED_KEYWORDS.has(key) || key === "items" || key === "additionalItems") continue;
		next[key] = normalizeToolSchemaDialect(value);
	}

	if (prefixItems || tupleItems) {
		const positional = prefixItems ?? tupleItems ?? [];
		const options = positional.map((item) => normalizeToolSchemaDialect(item));
		if (prefixItems) {

			if (schema.items === false) {
				if (next.maxItems === undefined || (typeof next.maxItems === "number" && next.maxItems > positional.length)) {
					next.maxItems = positional.length;
				}
			} else if (isPlainObject(schema.items)) {
				options.push(normalizeToolSchemaDialect(schema.items));
			}
		} else if (schema.additionalItems === false) {

			if (next.maxItems === undefined || (typeof next.maxItems === "number" && next.maxItems > positional.length)) {
				next.maxItems = positional.length;
			}
		} else if (isPlainObject(schema.additionalItems)) {
			options.push(normalizeToolSchemaDialect(schema.additionalItems));
		}

		next.items = options.length === 1 ? options[0] : { anyOf: options };
	} else if (isPlainObject(schema.items)) {
		next.items = normalizeToolSchemaDialect(schema.items);
	} else if ("items" in schema) {
		next.items = schema.items;
	}

	return next;
}

function normalizeToolsInPlace(tools: unknown): unknown[] | undefined {
	if (!Array.isArray(tools)) return undefined;
	let changed = false;
	const next = tools.map((entry) => {
		if (!isPlainObject(entry)) return entry;
		const nextEntry: Record<string, unknown> = { ...entry };
		let entryChanged = false;

		const patch = (obj: Record<string, unknown>, key: string) => {
			if (!(key in obj)) return;
			const normalized = normalizeToolSchemaDialect(obj[key]);
			if (normalized !== obj[key]) {
				obj[key] = normalized;
				entryChanged = true;
			}
		};

		if (isPlainObject(entry.function)) {
			const normalized = normalizeToolSchemaDialect(entry.function.parameters);
			if (normalized !== entry.function.parameters) {
				nextEntry.function = { ...entry.function, parameters: normalized };
				entryChanged = true;
			}
		}
		patch(nextEntry, "parameters");
		patch(nextEntry, "input_schema");
		patch(nextEntry, "parametersJsonSchema");

		if (Array.isArray(entry.functionDeclarations)) {
			nextEntry.functionDeclarations = entry.functionDeclarations.map((decl) => {
				if (!isPlainObject(decl)) return decl;
				const nextDecl = { ...decl };
				patch(nextDecl, "parameters");
				patch(nextDecl, "parametersJsonSchema");
				return nextDecl;
			});
			if (nextEntry.functionDeclarations !== entry.functionDeclarations) entryChanged = true;
		}

		if (!entryChanged) return entry;
		changed = true;
		return nextEntry;
	});
	return changed ? next : undefined;
}

export function normalizeToolSchemasInPayload(payload: unknown): Record<string, unknown> | undefined {
	if (!isPlainObject(payload)) return undefined;
	if ("tools" in payload) {
		const tools = normalizeToolsInPlace(payload.tools);
		if (tools) return { ...payload, tools };
	}
	return undefined;
}

export function createToolSchemaDialectExtension(): ExtensionFactory {
	return (pi) => {
		pi.on("before_provider_request", (event) => normalizeToolSchemasInPayload(event.payload));
	};
}
