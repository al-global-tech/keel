import {
	PI_HOST_OWNED_BUILTIN_EXTENSIONS,
	piAllBuiltinExtensions,
	resolvePiExtensionsIndexPath,
} from "./core/runtime/adapters/sdk/pi-builtin-extensions.js";

export interface SdkExtensionFactoryEntry {
	name: string;
	factory: (pi: any) => void | Promise<void>;
	builtin?: boolean;
	replaceable?: boolean;
	hidden?: boolean;
}

export function resolveSdkExtensionsIndexPath(): string | null {
	return resolvePiExtensionsIndexPath();
}

export async function getSdkBuiltinExtensionFactories(): Promise<SdkExtensionFactoryEntry[]> {
	const entries = await piAllBuiltinExtensions();
	return entries.map((entry) => ({ ...entry, hidden: true }));
}

export const SDK_DISABLED_BUILTIN_EXTENSIONS: string[] = [...PI_HOST_OWNED_BUILTIN_EXTENSIONS];
