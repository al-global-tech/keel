export interface WorkspaceTarget {

	cwd: string;

	sessionCwd?: string;
}

export interface WorkspaceHostPort {

	resolveTarget(input: string, from: string): Promise<WorkspaceTarget>;

	onChanged?(cwd: string, roots: readonly string[]): void | Promise<void>;
}
