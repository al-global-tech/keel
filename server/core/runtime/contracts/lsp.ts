export interface LspPort {

	liveDiagnostics?(absPath: string, cwd: string): Promise<string | null>;

	tool?(options: { cwd: string; lang(): string }): unknown;
}
