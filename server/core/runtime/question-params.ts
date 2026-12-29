import { Type, type TSchema } from "typebox";

export function questionOptionSchema() {
	return Type.Object({
		label: Type.String({ minLength: 1, description: "Display label (1-5 words)" }),
	});
}

export function richQuestionSchema() {
	const options = Type.Array(questionOptionSchema(), {
		description: "2-4 choices",
		minItems: 2,
		maxItems: 4,
	});
	return Type.Object({
		id: Type.String({ minLength: 1, description: "Unique identifier (snake_case)" }),
		question: Type.String({ minLength: 1, description: "Question text (markdown/HTML ok)" }),
		options: Type.Optional(options),
		multiSelect: Type.Optional(Type.Boolean({ description: "Allow multiple choices (default: false)" })),
	});
}

export function richQuestionsSchema(description = "Questions to ask (prefer 1).") {
	return Type.Array(richQuestionSchema(), { description, minItems: 1, maxItems: 3 });
}

const DECORATION_KEYS = ["description", "minItems", "maxItems", "minLength", "minimum", "maximum"] as const;

function stripDecoration(node: unknown): void {
	if (!node || typeof node !== "object") return;
	const record = node as Record<string, unknown>;
	for (const [key, value] of Object.entries(record)) {

		if (key === "properties") {
			if (value && typeof value === "object") for (const child of Object.values(value)) stripDecoration(child);
			continue;
		}
		if ((DECORATION_KEYS as readonly string[]).includes(key)) {
			delete record[key];
			continue;
		}
		stripDecoration(value);
	}
}

export function askQuestionsSchema(): TSchema {
	const schema = richQuestionsSchema();
	stripDecoration(schema);
	return schema;
}

export function relayQuestionsSchema(description: string) {
	return Type.Array(
		Type.Object({
			id: Type.String({ minLength: 1 }),
			question: Type.String({ minLength: 1 }),
			options: Type.Optional(
				Type.Array(
					Type.Object({
						label: Type.String({ minLength: 1 }),
					}),
					{ minItems: 2, maxItems: 4 },
				),
			),
			multiSelect: Type.Optional(Type.Boolean()),
		}),
		{ description, minItems: 1, maxItems: 3 },
	);
}

export function answersSchema(description?: string) {
	return Type.Array(
		Type.Object({
			id: Type.String(),
			selected: Type.Array(Type.String()),
			custom: Type.Optional(Type.String()),
		}),
		{ minItems: 1, maxItems: 3, ...(description ? { description } : {}) },
	);
}
