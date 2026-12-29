import type { CleanupFn, PluginDef } from "../kernel/types.js";

export interface PromptComposeInput {
	readonly sessionId: string;
	readonly cwd?: string;
	readonly toolGuidelines: readonly string[];
}

export interface PromptSlot {
	readonly id: string;

	readonly priority: number;
	render(input: PromptComposeInput): string | undefined;
}

export class PromptComposer {
	private readonly slots = new Map<string, PromptSlot>();

	addSlot(slot: PromptSlot): CleanupFn {
		this.slots.set(slot.id, slot);
		return () => {
			if (this.slots.get(slot.id) === slot) {
				this.slots.delete(slot.id);
			}
		};
	}

	compose(input: PromptComposeInput): string {
		const ordered = [...this.slots.values()].sort((a, b) => a.priority - b.priority);
		const sections: string[] = [];
		for (const slot of ordered) {
			const text = slot.render(input)?.trim();
			if (text) sections.push(text);
		}
		if (input.toolGuidelines.length > 0) {
			sections.push(["## Tool Guidelines", ...input.toolGuidelines.map((g) => `- ${g}`)].join("\n"));
		}
		return sections.join("\n\n");
	}
}

export function createPromptComposerPlugin(baseSoul?: string): PluginDef {
	return {
		id: "core-prompt-composer",
		description: "Structured slot-based system prompt composer",
		provides: ["promptComposer"],
		apply(ctx) {
			const composer = new PromptComposer();
			if (baseSoul?.trim()) {
				const dispose = composer.addSlot({
					id: "base-soul",
					priority: 10,
					render: () => baseSoul,
				});
				ctx.effect(dispose);
			}
			ctx.provide("promptComposer", composer);
		},
	};
}
