export interface SessionOwnerInfo {
	clientId: string;
	convId: string;
	title: string;
	cwd: string;
	isStreaming: boolean;
	connected: boolean;
}

export interface ProjectRunnerInfo {
	clientId: string;
	title: string;
	sessionFile?: string;
}
