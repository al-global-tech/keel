export type ModelErrorKind = "gateway" | "auth" | "quota" | "model" | "stall" | "unknown";

export interface ModelRetrySummary {
	attempt: number;
	maxAttempts: number;
}

export interface ModelErrorReport {
	kind: ModelErrorKind;
	status?: number;
	summary: string;
	retries?: ModelRetrySummary;
}
