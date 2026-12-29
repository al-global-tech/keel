import {
	PluginHost,
	type ModeGate,
	type ModelTransport,
	type PluginDef,
	type ProfilePatch,
} from "../../keel-engine/src/index.js";

export interface KeelHostSlots {

	readonly soul: () => string;
	readonly planMode: () => string;
	readonly delegateMode: () => string;
}

export interface KeelHostInput {
	readonly base: readonly PluginDef[];
	readonly patches: readonly ProfilePatch[];

	readonly transport?: ModelTransport;
	readonly planGate: ModeGate | null;
	readonly delegateGate: ModeGate | null;

	readonly enabled: { readonly planMode: boolean; readonly delegateMode: boolean };
	readonly slots: KeelHostSlots;
}

export async function startKeelHost(input: KeelHostInput): Promise<PluginHost> {
	const host = new PluginHost(input.base, input.patches);
	if (input.transport) host.preProvide("transport", input.transport);
	await host.start();

	input.planGate?.setEnabled(input.enabled.planMode);
	input.delegateGate?.setEnabled(input.enabled.delegateMode);

	const composer = host.get("promptComposer");
	composer.addSlot({ id: "keel-soul", priority: 10, render: () => input.slots.soul() });
	composer.addSlot({ id: "plan-mode", priority: 20, render: () => input.slots.planMode() });
	composer.addSlot({ id: "delegate-mode", priority: 21, render: () => input.slots.delegateMode() });
	return host;
}
