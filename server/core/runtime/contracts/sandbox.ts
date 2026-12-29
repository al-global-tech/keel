export interface SandboxCreated {

	path: string;
}

export interface SandboxPromoted {

	targetPath: string;
}

export interface SandboxLocated {
	id: string;

	path: string;
	name: string;

	sourcePath?: string;
}

export interface SandboxPort {

	locate(path?: string): Promise<SandboxLocated | undefined>;

	create(opts: { name?: string; sourcePath?: string; ephemeral?: boolean }): Promise<SandboxCreated>;

	reset(path?: string): Promise<void>;

	persist(path?: string): Promise<void>;

	promote(targetPath: string, path?: string, switchToTarget?: boolean): Promise<SandboxPromoted>;

	diff(path?: string, requestId?: string): Promise<void>;

	applyToSource(path: string | undefined, expectedRevision: string): Promise<void>;

	destroy(path: string): Promise<void>;
}
