export interface RemoteSdkOperations {

	bash?: unknown;

	write?: unknown;

	read?: unknown;

	edit?: unknown;

	ls?: unknown;

	find?: unknown;

	grepExecute?: (params: {
		pattern: string;
		path?: string;
		glob?: string;
		ignoreCase?: boolean;
		literal?: boolean;
		context?: number;
		limit?: number;
	}) => Promise<string>;
}

export type RemoteSdkOperationsFactory = (cwd: string) => RemoteSdkOperations | null | undefined;
